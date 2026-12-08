// @doc Speed-keyed downforce (#7922, #6563 fix 1): one v²-keyed lateral mu for player and AI; Spoon/Stowe minimum speeds within ±10 % of OpenF1.
// The lateral mu is LAT_MAX * (1 + DOWNFORCE * min(1, (v/vTop)^2)), keyed on SPEED only
// (docs/PHYSICS.md §Curvature channels). The AI reads the same DOWNFORCE as the player
// (AiDrive's AI_DF), and a headless solo lap of the fastest scripted car takes Suzuka's
// Spoon and Silverstone's Stowe within ±10 % of the 2025 pole-lap minimums
// (tests/data/corner-speed-refs.json, tools/check/corner-speeds.mjs). Maggotts-Becketts
// is NOT pinned: its T11 centreline radius (~60 m) caps it near 0.71 of real at any
// speed-only mu that keeps Stowe in band — a geometry finding for survey-track (#7922).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { measure, loadRefs } from "../../tools/check/corner-speeds.mjs";

function load() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite, Float64Array });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-parts.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/physics/ai-drive.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return { A: vm.runInContext("AiDrive", ctx), PC: ctx.PhysicsConsts };
}

test("the AI's wing term is PhysicsConsts.DOWNFORCE, the player's number", () => {
  const { A, PC } = load();
  for (const v of [0, 20, 45, 64, 72]) {
    const q2 = Math.min(1, (v / PC.VMAX) ** 2);
    assert.ok(Math.abs(A.lateralScale(v, 0.5, 1, 1, PC.VMAX) - (1 + PC.DOWNFORCE * q2)) < 1e-12, `v ${v}`);
  }
});

test("the speed-keyed mu: LAT_MAX at rest, F1-like g in fast corners", () => {
  const { A, PC } = load();
  const g = (kph) => PC.LAT_MAX * A.lateralScale(kph / 3.6, 0.5, 1, 1, PC.VMAX) / 9.81;
  assert.equal(g(0), PC.LAT_MAX / 9.81);
  assert.ok(g(100) < 2.8, `slow corners stay mechanical: ${g(100).toFixed(2)} g at 100 km/h`);
  assert.ok(g(230) > 4.3 && g(230) < 5.2, `${g(230).toFixed(2)} g at 230 km/h (a 2025 car pulls ~4.5-5 g)`);
});

const refs = loadRefs();
for (const [track, name] of [["suzuka", "Spoon"], ["silverstone", "Stowe"]]) {
  test(`${track} ${name}: the fastest AI's minimum speed is within ±10 % of OpenF1 (PACE 1)`, async () => {
    const r = await measure({ track, refs, difficulty: "hard", laps: 1, seed: 1, pace: 1 });
    const row = r.refs.find((x) => x.name === name);
    assert.ok(row && row.oursKph != null, `${name} matched a game corner`);
    assert.ok(Math.abs(row.ratio - 1) <= 0.1, `${name}: ours ${row.oursKph} km/h vs real ${row.realKph} (ratio ${row.ratio})`);
  });
}
