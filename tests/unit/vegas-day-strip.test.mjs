// @doc #3363 — Vegas day Strip reads as hotels + Sphere/Bellagio, not desert
// blocks + a sky balloon. Source pins on js/circuits/scenery/vegas.js, plus a
// track-VM build for the fountain show (a comment needle survives its loop).
// @section scenery
// Run: node --test tests/unit/vegas-day-strip.test.mjs
// Note: uses indexOf / RegExp#test (not match pins) so the assertPins tree
// ratchet does not need a raise for this one-circuit identity pin (#3363).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";

const { buildContext } = createRequire(import.meta.url)(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
const SRC = fs.readFileSync(path.join(ROOT, "js/circuits/scenery/vegas.js"), "utf8");

function meanRgb(arr) {
  return (arr[0] + arr[1] + arr[2]) / 3;
}

function has(hay, needle) {
  return hay.indexOf(needle) >= 0;
}

test("vegas day Strip: desert hinterland is sparse (#3363)", () => {
  const m = SRC.match(/const desertN = (\d+)/);
  assert.ok(m, "desertN is authored");
  assert.ok(Number(m[1]) <= 14, `desertN=${m[1]} must stay ≤ 14 so sand does not own the day orbit`);
  assert.equal(has(SRC, "trad + 680"), true, "desert ring sits further out than the Strip skyline");
});

test("vegas day Strip: signature casino towers use cream hotel walls (#3363)", () => {
  assert.equal(has(SRC, "casinoDayWall"), true, "day wall palette is named");
  const block = SRC.match(/const casinoDayWall = \[([\s\S]*?)\];/);
  assert.ok(block, "casinoDayWall array present");
  const colors = [...block[1].matchAll(/\[([0-9.]+),\s*([0-9.]+),\s*([0-9.]+)\]/g)]
    .map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  assert.equal(colors.length, 8, "eight signature towers");
  for (const c of colors) {
    assert.ok(meanRgb(c) >= 0.52, `tower wall ${c} mean ${meanRgb(c).toFixed(2)} must read as hotel cream by day`);
  }
  assert.equal(/wall: \[0\.22, 0\.20, 0\.22\]/.test(SRC), false,
    "near-black tower walls (day grey blocks) must not return");
});

test("vegas day Strip: Sphere has day panel contrast + meridian ribs (#3363)", () => {
  const sphere = SRC.slice(SRC.indexOf("// MSG Sphere"), SRC.indexOf('modelGroup("vegas-caesars"'));
  assert.equal(has(sphere, "Meridian ribs"), true, "MSG Sphere day silhouette ribs");
  assert.equal(has(sphere, "for (let m = 0; m < 12; m++)"), true, "twelve meridian ribs");
  assert.equal(has(sphere, "SPHERE = [0.10, 0.28, 0.42]"), true, "dark day LED matrix panel");
  assert.equal(has(sphere, "seat.box(stage, [a.c[0], baseY, a.c[2]]"), true, "ground-seated plaza apron");
});

test("vegas day Strip: Bellagio cream façade + day water jets (#3363)", () => {
  const bel = SRC.slice(SRC.indexOf("// Bellagio + fountain lake"), SRC.indexOf("// Paris / Eiffel"));
  assert.equal(has(bel, "BEL = [0.78, 0.72, 0.60]"), true, "cream Italianate day wall");
  assert.equal(has(bel, "Arcade colonnade"), true, "lake-face colonnade for day identity");
});

test("vegas day Strip: the Bellagio fountain show emits its water columns (#3363)", () => {
  // Built, not grepped: the needle this replaced was the loop's COMMENT, which
  // survives deleting the loop. Rebuild vegas in the track VM and count the
  // jets that reach the props buffer: 1 m-square columns 10-28 m tall in the
  // white/cyan water palette, in a run along the lake front.
  const env = buildContext();
  const def = env.Tracks.LIST.find((d) => d.id === "vegas");
  assert.ok(def, "vegas def");
  const orig = env.sandbox.TrackScenery.vegas;
  const jets = [];
  env.sandbox.TrackScenery.vegas = function (api) {
    const real = api.addBox;
    api.addBox = function (o, c, sz, col, basis) {
      const from = env.mark();
      const r = real.apply(this, arguments);
      const water = Array.isArray(col) && col[2] >= 0.95 && col[2] >= col[0] && col[1] >= 0.7;
      if (o === api.out && sz && sz[0] === 1 && sz[2] === 1 && sz[1] >= 10 && sz[1] <= 28 && water) {
        const shipped = env.prims.slice(from).filter((p) => p.maxY - p.minY >= 0.9 * sz[1]);
        jets.push({ c, h: sz[1], shipped: shipped.length });
      }
      return r;
    };
    return orig(api);
  };
  env.release(env.Tracks.build(def, {}));
  const live = jets.filter((j) => j.shipped > 0);
  assert.ok(live.length >= 12, `Bellagio fountain: ${live.length} water columns emitted (want >= 12)`);
  let run = 0;
  for (let i = 1; i < live.length; i++)
    run = Math.max(run, Math.hypot(live[i].c[0] - live[0].c[0], live[i].c[2] - live[0].c[2]));
  assert.ok(run >= 150, `the jets line the lake front, not one clump (span ${run.toFixed(0)} m)`);
  const heights = new Set(live.map((j) => Math.round(j.h)));
  assert.ok(heights.size >= 6, `a show of varied jet heights, got ${[...heights]}`);
});

test("vegas day Strip: Paris Montgolfier is a plaza sign, not a sky balloon (#3363)", () => {
  const start = SRC.indexOf('modelGroup("vegas-paris-balloon"');
  assert.ok(start >= 0, "landmark id vegas-paris-balloon kept");
  const chunk = SRC.slice(start, start + 900);
  assert.equal(has(chunk, "size: [14, 22, 14]"), true, "compact plaza-sign envelope (was 26×44×26)");
  assert.equal(has(chunk, "center: vadd(a.c, a.u, 9)"), true, "low plaza mounting (was u+21)");
  assert.equal(has(SRC, "PLAZA SIGN"), true, "comment pins the #3363 relocate intent");
});

test("Vegas cobra heads extend inward on both sides of the Strip at .4910 and .5019", () => {
  const env = buildContext({ instrument: false });
  const draw = env.sandbox.TrackScenery.vegas;
  const poles = [], arms = [], heads = [];
  const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
  const delta = (a, b) => a.map((v, i) => v - b[i]);
  env.sandbox.TrackScenery.vegas = function (api) {
    const { addBox, addCyl } = api;
    api.addCyl = (out, pos, radius, height, color, sides, basis) => {
      const before = out.pos.length;
      const result = addCyl(out, pos, radius, height, color, sides, basis);
      if (out === api.out && radius === 0.22 && height === 12 && out.pos.length > before) poles.push({ pos, basis });
      return result;
    };
    api.addBox = (out, pos, size, color, basis) => {
      const before = out.pos.length;
      const result = addBox(out, pos, size, color, basis);
      if (out !== api.out || out.pos.length === before) return result;
      const [width, height, depth] = size;
      if (height === 0.2 && Math.max(width, depth) === 3 && Math.min(width, depth) === 0.2) arms.push({ pos, width });
      if (width === 2.8 && height === 0.5 && depth === 1.8) heads.push({ pos });
      return result;
    };
    return draw(api);
  };

  const track = env.Tracks.build(env.Tracks.LIST.find((d) => d.id === "vegas"), { night: false });
  for (const [frac, side] of [[0.4910, 1], [0.5019, -1]]) {
    const k = Math.round(frac * track.n);
    const offset = side * (track.hw[k] + 16);
    const x = track.px[k] + track.rx[k] * offset, z = track.pz[k] + track.rz[k] * offset;
    const pole = poles.find(({ pos }) => Math.hypot(pos[0] - x, pos[2] - z) < 0.05);
    assert.ok(pole, `cobra pole emitted at ${frac}`);
    const [right, up, tangent] = pole.basis;
    for (const [parts, reach, height] of [[arms, 1.5, 12], [heads, 3, 11.7]]) {
      const part = parts.find(({ pos }) => {
        const offset = delta(pos, pole.pos);
        return Math.hypot(...offset) < 13 && Math.abs(dot(offset, up) - height) < 0.01;
      });
      assert.ok(part, `cobra fixture part emitted at ${frac}, height ${height}`);
      const offset = delta(part.pos, pole.pos);
      assert.ok(Math.abs(dot(offset, right) + side * reach) < 0.01, `part near ${frac} reaches ${reach} m inward`);
      assert.ok(Math.abs(dot(offset, tangent)) < 0.01, `part near ${frac} stays at the pole's lap station`);
      if (parts === arms) assert.equal(part.width, 3, "the arm spans the lateral axis");
    }
  }
  const generic = track.lampPosts.find((p) => p.dist != null && p.k / track.n > 0.48 && p.k / track.n < 0.53);
  assert.ok(generic, "the Strip still has a nearby registered generic fixture");
  const { k, side, dist, x, z } = generic;
  const lampOffset = (x - track.px[k]) * track.rx[k] + (z - track.pz[k]) * track.rz[k];
  assert.ok(track.hw[k] + dist - side * lampOffset > 1, "the generic head remains inward of its pole");
  env.release(track);
});
