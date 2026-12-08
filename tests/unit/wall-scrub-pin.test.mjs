/* wall-scrub-pin.test.mjs — the wall-scrub trio (wallHitLoss, wallSteerScrub,
 * wallAiScrub) over a value table: the characterization pin for #9279 m2,
 * which moves the trio from AiDrive into WallClamp (its only reader).
 * Every street flag a caller can hand it (wall-clamp.js passes !!track.street;
 * wallAiScrub takes none) must return the same number after the move.
 *
 * Run: node --test tests/unit/wall-scrub-pin.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function load() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js",
    "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/race/sporting-regs.js",
    "js/physics/ai-drive.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return vm.runInContext("AiDrive", ctx);
}

const HOME = load();

// [street argument, wallHitLoss, wallSteerScrub]
const TABLE = [
  [false, 0.28, 16],
  [true, 0.30, 20],
];

test("wallHitLoss / wallSteerScrub: the street table, bit for bit", () => {
  for (const [street, loss, steer] of TABLE) {
    assert.equal(HOME.wallHitLoss(street), loss, `wallHitLoss(${street})`);
    assert.equal(HOME.wallSteerScrub(street), steer, `wallSteerScrub(${street})`);
  }
});

test("wallAiScrub: one constant, 12 m/s², whatever it is handed", () => {
  for (const arg of [undefined, false, true]) assert.equal(HOME.wallAiScrub(arg), 12, `wallAiScrub(${arg})`);
  assert.equal(HOME.wallAiScrub(), 12);
});
