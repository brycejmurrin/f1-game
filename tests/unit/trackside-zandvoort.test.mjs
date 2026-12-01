// Zandvoort trackside matches the real place: per-corner run-off surface and barrier side.
//
// Runs Zandvoort's real scenery(api) in the track-build VM and records its
// tyreWall / guardrail / groundPatch calls. Each corner's run-off and barrier
// belong on its OUTSIDE (no sceneryStartFrac, so authored = def.turns frac; a
// right-hander's outside is side -1). Before this pin the Hugenholtz and
// Luyendyk walls stood on the inside, and Tarzan's raised gravel slab sat 200 m
// early on the inside. References: the RUNOFF comment in js/circuits/scenery/zandvoort.js.
//
// Run: node --test tests/unit/trackside-zandvoort.test.mjs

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
const SAND = "sand", TARMAC = "tarmac", EPOXY = "epoxy";
// Sand gravel is warm and light (r > 0.7); the epoxy border is a darker brown; grey asphalt is neither.
const surfaceOf = (col) => (col[0] - col[2] <= 0.15 ? TARMAC : col[0] > 0.7 ? SAND : EPOXY);

// [name, apex, outside side, run-off surface, barrier: "tyre" | "armco"]
const CORNERS = [
  ["T1 Tarzan", 0.086, -1, SAND, "tyre"], ["T2 Gerlachbocht", 0.1667, -1, SAND, "tyre"],
  ["T3 Hugenholtz", 0.2084, 1, TARMAC, "tyre"], ["T4", 0.2505, -1, SAND, "armco"],
  ["T5", 0.2957, 1, SAND, "armco"], ["T6", 0.3368, -1, SAND, "armco"],
  ["T7 Scheivlak", 0.3953, -1, SAND, "tyre"], ["T8", 0.4845, -1, SAND, "tyre"],
  ["T9", 0.5338, -1, SAND, "tyre"], ["T10", 0.5889, 1, SAND, "armco"],
  ["T11", 0.7312, -1, SAND, "armco"], ["T12", 0.7558, 1, SAND, "armco"],
  ["T13", 0.8327, -1, SAND, "armco"], ["T14 Arie Luyendyk", 0.9105, -1, SAND, "tyre"],
];

test("zandvoort: each corner's barrier and run-off sit on its outside, in the real surface", () => {
  const { calls, n } = record("zandvoort");
  assert.ok(n > 0, "scenery(api) did not run");
  const bad = [];
  for (const [name, apex, side, surf, kind] of CORNERS) {
    const pool = kind === "armco" ? calls.guardrail : calls.tyreWall;
    const walls = pool.filter(([s0, s1, sd]) => sd === side && inSpan(apex, s0 - 0.01, s1 + 0.01));
    if (!walls.length) bad.push(`${name}: no ${kind} on side ${side}`);
    const inside = calls.tyreWall.filter(([s0, s1, sd]) => sd === -side && inSpan(apex, s0, s1));
    if (inside.length) bad.push(`${name}: barrier on the INSIDE ${JSON.stringify(inside[0].slice(0, 3))}`);
    const pads = calls.groundPatch.filter(([k, sd]) => sd === side && near(k / n, apex, 0.02));
    if (!pads.length) bad.push(`${name}: no run-off on side ${side}`);
    else if (!pads.some((p) => surfaceOf(p[4]) === surf)) bad.push(`${name}: run-off is not ${surf}`);
    // T11/T12: the 1 m epoxy "fake gravel" border sits against the track edge.
    if (/^T1[12]$/.test(name) && !pads.some((p) => surfaceOf(p[4]) === EPOXY && p[2] <= 1.6 && p[3][0] <= 1.2))
      bad.push(`${name}: no 1 m epoxy border at the track edge`);
    // The barrier stands behind the run-off, not in front of it.
    const wallGap = Math.min(...walls.map((w) => w[3]));
    const past = pads.filter((p) => near(p[0] / n, apex, 0.01) && p[2] < wallGap && p[2] + p[3][0] > wallGap + 0.1);
    if (walls.length && past.length) bad.push(`${name}: run-off reaches past the barrier at gap ${wallGap}`);
  }
  assert.deepEqual(bad, []);
});
