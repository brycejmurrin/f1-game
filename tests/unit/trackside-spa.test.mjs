// Spa trackside matches the real place: per-corner run-off surface and barrier side.
//
// Runs Spa's real scenery(api) in the track-build VM and records its tyreWall /
// groundPatch calls. Each corner's run-off and barrier belong on its OUTSIDE
// (authored apex = FIA turn frac - def._sceneryShift 0.9577). Before this pin the
// "Les Combes" wall stood at Eau Rouge, "Pouhon" at Bruxelles, "Bus Stop" at
// Blanchimont, and Stavelot's run-off on the inside. References: the RUNOFF
// table comment in js/circuits/scenery/spa.js.
//
// Run: node --test tests/unit/trackside-spa.test.mjs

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
  const calls = { tyreWall: [], groundPatch: [] };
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

const inSpan = (s, s0, s1) => s >= s0 && s <= s1;
const near = (a, b, tol) => Math.abs(((a - b + 1.5) % 1) - 0.5) <= tol;
const GRAVEL = "gravel", ASPHALT = "asphalt";
const surfaceOf = (col) => (col[0] - col[2] > 0.08 && col[0] > 0.5 ? GRAVEL : ASPHALT);

// [name, authored apex, outside side, run-off surface, TecPro?]
const CORNERS = [
  ["La Source", 0.0774, -1, GRAVEL, false], ["Raidillon", 0.2041, -1, GRAVEL, true],
  ["Les Combes", 0.3681, -1, GRAVEL, true], ["Pouhon", 0.5800, 1, GRAVEL, false],
  ["Stavelot", 0.7280, -1, GRAVEL, false], ["Blanchimont", 0.8575, 1, GRAVEL, false],
  ["Bus Stop", 0.9859, -1, ASPHALT, true],
];

test("spa: each corner's barrier and run-off sit on its outside, in the real surface", () => {
  const { calls, n } = record("spa");
  assert.ok(n > 0, "scenery(api) did not run");
  const bad = [];
  for (const [name, apex, side, surf, tecpro] of CORNERS) {
    const walls = calls.tyreWall.filter(([s0, s1, sd]) => sd === side && inSpan(apex, s0 - 0.01, s1 + 0.01));
    if (!walls.length) bad.push(`${name}: no barrier on side ${side}`);
    else if (tecpro && !walls.some((w) => w[5] && w[5].style === "tecpro")) bad.push(`${name}: not TecPro`);
    const inside = calls.tyreWall.filter(([s0, s1, sd]) => sd === -side && inSpan(apex, s0, s1));
    if (inside.length) bad.push(`${name}: barrier on the INSIDE ${JSON.stringify(inside[0].slice(0, 3))}`);
    const pads = calls.groundPatch.filter(([k, sd]) => sd === side && near(k / n, apex, 0.02));
    if (!pads.length) bad.push(`${name}: no run-off on side ${side}`);
    else if (!pads.some((p) => surfaceOf(p[4]) === surf)) bad.push(`${name}: run-off is not ${surf}`);
  }
  assert.deepEqual(bad, []);
});
