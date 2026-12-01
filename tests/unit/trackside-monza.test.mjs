// Monza trackside matches the real place: per-corner run-off surface and barrier side.
//
// Runs Monza's real scenery(api) in the track-build VM and records its tyreWall /
// guardrail / groundPatch calls. Each corner's run-off and barrier belong on its
// OUTSIDE (no sceneryStartFrac, so authored = FIA turn frac; a right-hander's
// outside is side -1). Before this pin the Roggia and Ascari walls stood on the
// inside of T4 and T10, Lesmo 2 had none, and every wall stood in front of its
// own gravel. References: the RUNOFF comment in js/circuits/scenery/monza.js.
//
// Run: node --test tests/unit/trackside-monza.test.mjs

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
  const calls = { tyreWall: [], guardrail: [], groundPatch: [] };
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
const GRAVEL = "gravel", TARMAC = "tarmac";
// Sandy gravel is warm and light; grey tarmac and the red/white painted bands are not.
const surfaceOf = (col) => (col[0] > 0.5 && col[1] > 0.45 && col[0] - col[2] > 0.15 ? GRAVEL : TARMAC);

// [name, apex, outside side, run-off surface, barrier: "tecpro" | "tyre" | "armco"]
const CORNERS = [
  ["T1 Rettifilo", 0.0962, -1, TARMAC, "tecpro"], ["T2 Rettifilo", 0.1022, 1, GRAVEL, "tecpro"],
  ["T3 Curva Grande", 0.1918, -1, GRAVEL, "armco"],
  ["T4 Roggia", 0.3057, 1, GRAVEL, "tecpro"], ["T5 Roggia", 0.3122, -1, GRAVEL, "tecpro"],
  ["T6 Lesmo 1", 0.3692, -1, GRAVEL, "tyre"], ["T7 Lesmo 2", 0.4321, -1, GRAVEL, "tyre"],
  ["T8 Ascari", 0.6177, 1, GRAVEL, "tecpro"], ["T9 Ascari", 0.6309, -1, GRAVEL, "tyre"],
  ["T10 Ascari", 0.6497, 1, GRAVEL, "tecpro"], ["T11 Parabolica", 0.8387, -1, GRAVEL, "tyre"],
];

test("monza: each corner's barrier and run-off sit on its outside, in the real surface", () => {
  const { calls, n } = record("monza");
  assert.ok(n > 0, "scenery(api) did not run");
  const bad = [];
  for (const [name, apex, side, surf, kind] of CORNERS) {
    const pool = kind === "armco" ? calls.guardrail : calls.tyreWall;
    const walls = pool.filter(([s0, s1, sd]) => sd === side && inSpan(apex, s0 - 0.01, s1 + 0.01));
    if (!walls.length) bad.push(`${name}: no ${kind} on side ${side}`);
    else if (kind === "tecpro" && !walls.some((w) => w[5] && w[5].style === "tecpro")) bad.push(`${name}: not TecPro`);
    const inside = calls.tyreWall.filter(([s0, s1, sd]) => sd === -side && inSpan(apex, s0, s1));
    if (inside.length) bad.push(`${name}: barrier on the INSIDE ${JSON.stringify(inside[0].slice(0, 3))}`);
    // The barrier stands behind the run-off, not in front of it.
    const pads = calls.groundPatch.filter(([k, sd]) => sd === side && near(k / n, apex, 0.02));
    if (!pads.length) bad.push(`${name}: no run-off on side ${side}`);
    else if (!pads.some((p) => surfaceOf(p[4]) === surf)) bad.push(`${name}: run-off is not ${surf}`);
    for (const w of walls) {
      const front = pads.filter((p) => near(p[0] / n, apex, 0.01) && p[2] < w[3] && p[2] + p[3][0] > w[3] + 0.1);
      if (kind !== "armco" && front.length) bad.push(`${name}: run-off reaches past the barrier at gap ${w[3]}`);
    }
  }
  assert.deepEqual(bad, []);
});
