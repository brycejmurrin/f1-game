// Trackside matches the real place: per-corner run-off surface and barrier side.
//
// Runs each circuit's real scenery(api) in the track-build VM, records the
// tyreWall / groundPatch / marshalPost calls it makes, and pins them against a
// table of the real corners (authored frame = FIA turn frac - def._sceneryShift).
// A corner's barrier and run-off belong on its OUTSIDE: Silverstone had Copse,
// Stowe, Club and Abbey tyre walls on the inside, 3.5 m off the kerb.
// References are in each circuit's scenery file beside the table it pins.
//
// Run: node --test tests/unit/trackside-real-place.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));

function record(id) {
  const env = buildContext();
  const calls = { tyreWall: [], groundPatch: [], marshalPost: [] };
  let n = 0;
  const orig = env.sandbox.TrackScenery[id];
  env.sandbox.TrackScenery[id] = function (api) {
    n = api.n;
    for (const name of Object.keys(calls)) {
      const real = api[name];
      api[name] = function (...args) { calls[name].push(args); return real.apply(this, args); };
    }
    return orig(api);
  };
  const track = env.Tracks.build(env.Tracks.LIST.find((d) => d.id === id), {});
  env.release(track);
  return { calls, n };
}

const inSpan = (s, s0, s1) => (s0 <= s1 ? s >= s0 && s <= s1 : s >= s0 || s <= s1);
const near = (a, b, tol) => Math.abs(((a - b + 1.5) % 1) - 0.5) <= tol;

const GRAVEL = "gravel", ASPHALT = "asphalt";
// [name, authored apex, outside side, run-off surface]
const CORNERS = {
  silverstone: [
    ["Copse", 0.9996, -1, ASPHALT], ["Becketts T11", 0.1091, -1, GRAVEL],
    ["Becketts T12", 0.1372, 1, GRAVEL], ["Stowe", 0.3336, -1, GRAVEL],
    ["Abbey", 0.5472, -1, ASPHALT], ["Village", 0.6300, -1, ASPHALT],
    ["Loop", 0.6533, 1, ASPHALT], ["Brooklands", 0.8182, 1, ASPHALT],
    ["Luffield", 0.8395, -1, GRAVEL], ["Woodcote", 0.8970, -1, ASPHALT],
  ],
};
// Gravel reads warm and pale; asphalt is a neutral grey.
const surfaceOf = (col) => (col[0] - col[2] > 0.08 && col[0] > 0.5 ? GRAVEL : ASPHALT);

for (const [id, corners] of Object.entries(CORNERS)) {
  test(`${id}: each corner's tyre wall and run-off sit on its outside, in the real surface`, () => {
    const { calls, n } = record(id);
    assert.ok(n > 0, `${id}: scenery(api) did not run`);
    const bad = [];
    for (const [name, apex, side, surf] of corners) {
      const wall = calls.tyreWall.some(([s0, s1, sd]) => sd === side && inSpan(apex, s0 - 0.004, s1 + 0.004));
      if (!wall) bad.push(`${name}: no tyre wall on side ${side} at ${apex}`);
      const wrong = calls.tyreWall.filter(([s0, s1, sd]) => sd === -side && inSpan(apex, s0, s1));
      if (wrong.length) bad.push(`${name}: tyre wall on the INSIDE (${JSON.stringify(wrong[0].slice(0, 3))})`);
      const pads = calls.groundPatch.filter(([k, sd]) => sd === side && near(k / n, apex, 0.012));
      if (!pads.length) bad.push(`${name}: no run-off patch on side ${side}`);
      else if (!pads.some((p) => surfaceOf(p[4]) === surf)) bad.push(`${name}: run-off is not ${surf}`);
    }
    assert.deepEqual(bad, []);
  });
}

test("silverstone: Copse, Stowe and Club are red/white TecPro", () => {
  const { calls } = record("silverstone");
  for (const [name, apex] of [["Copse", 0.9996], ["Stowe", 0.3336], ["Club", 0.4575]]) {
    const runs = calls.tyreWall.filter(([s0, s1, sd, , , o]) =>
      sd === -1 && o && o.style === "tecpro" && inSpan(apex, s0 - 0.012, s1 + 0.012));
    assert.ok(runs.length >= 1, `${name}: no TecPro run`);
  }
  const cols = new Set(calls.tyreWall.filter((c) => c[5] && c[5].style === "tecpro").map((c) => c[4].join(",")));
  assert.equal(cols.size, 2, "TecPro alternates two colours");
});

test("silverstone: marshal posts stand at the FIA's 31 stations, behind the fence", () => {
  const { calls } = record("silverstone");
  const behind = calls.marshalPost.filter(([, , gap]) => gap >= 12);
  assert.equal(behind.length, 31);
  assert.equal(calls.marshalPost.length - behind.length, 0, "no marshal post in front of the catch fence");
});
