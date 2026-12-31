/* AiPace unit tests — the AI-only vmax stages (js/physics/ai-pace.js), pure, no browser.
 *
 * #7882 member 1 (#7495 row 4, decision D): AiPace.pre handed the catch-up band the UNTRIMMED pace scale
 * (tierV × skill × DIFF.ai) while base() applies the #5330 paceTrim. applyVmax divides BAND_CEIL by that scale, so
 * a car the trim lifts was licensed past the ceiling. The pin: base × band never exceeds BAND_CEIL, for every
 * difficulty, tier and a skill span wider than the roster's.
 *
 * Run: node --test tests/unit/ai-pace.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const FILES = ["js/physics/consts.js", "js/core/mat4.js", "js/data/teams.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js",
  "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/ai-pace.js"];

function load() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite, JSON });
  ctx.window = ctx;
  seedLog(ctx);
  for (const f of FILES) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  vm.runInContext("AiBand.setMode(\"catchup\")", ctx);   // the band is opt-in; the pin is about catchup mode
  return vm.runInContext("({ AiPace, AiDrive, Teams, PC: window.PhysicsConsts })", ctx);
}

const { AiPace, AiDrive, Teams, PC } = load();
const CEIL = PC.BAND_CEIL;
const SKILLS = [0.9, 0.94, 0.97, 1.0, 1.02, 1.05];

/** Run AiPace.base then AiPace.pre with a lead human far enough ahead to saturate the band; vmax in pace units. */
function banded(dd, tier, skill, tierV = Teams.TIER_V[tier]) {
  const c = { tier, tierV, skill, prog: 1000, _bandNow: 0 };
  const v0 = AiPace.base(tierV, skill, dd.ai, Teams.TIER_V[tier], CEIL);
  const P = { safeV: Infinity, vT: 1, vmaxK: 1, lead: { prog: 1000 + 5000 }, total: 6000, raceT: 120, launchT0: 0,
    dd: { ai: dd.ai, band: 0.5 }, ceil: CEIL };   // band authority far past any DIFF row: the cap alone must hold
  return { v0, v: AiPace.pre(c, v0, P), band: c._bandNow };
}

test("BAND_CEIL is finite and at or under the player's own scale", () => {
  assert.ok(Number.isFinite(CEIL) && CEIL > 0.9 && CEIL <= 1, String(CEIL));
});

test("the catch-up band keeps the trimmed AI pace at or under BAND_CEIL (#7882)", () => {
  let checked = 0, liftedByTrim = 0, liftedByBand = 0;
  for (const [level, dd] of Object.entries(PC.DIFF)) {
    for (let tier = 0; tier < Teams.TIER_V.length; tier++) {
      for (const skill of SKILLS) {
        const r = banded(dd, tier, skill);
        assert.ok(r.band > 0, `${level} t${tier} s${skill}: the band engaged`);
        assert.ok(r.v <= CEIL + 1e-12, `${level} t${tier} s${skill}: banded ${r.v} > BAND_CEIL ${CEIL}`);
        assert.ok(r.v >= r.v0, "the band never slows a car");
        const want = Math.min(CEIL, r.v0 * (1 + r.band));   // #14976 R19: and it does lift one with room below the ceiling
        assert.ok(Math.abs(r.v - want) < 1e-9, `${level} t${tier} s${skill}: banded ${r.v}, expected ${want}`);
        if (want > r.v0 + 1e-6) liftedByBand++;
        if (AiDrive.paceTrim(Teams.TIER_V[tier] * skill) > 1) liftedByTrim++;
        checked++;
      }
    }
  }
  assert.ok(liftedByTrim > 0, "the sweep includes cars the #5330 trim lifts (the case the bug let past the ceiling)");
  assert.ok(liftedByBand > 0, "the sweep includes cars with room for the band to lift them");
  assert.ok(checked >= 60);
});

// #14976 R20: this ran on inputs with v0 === CEIL, behind an `if (v0 < CEIL)`, so it asserted nothing.
test("the band cap uses base()'s trimmed scale: a trim-lifted car is banded to exactly the ceiling", () => {
  const tier = 0, skill = 0.97;
  assert.ok(AiDrive.paceTrim(Teams.TIER_V[tier] * skill) > 1, "this car is trim-lifted");
  for (const [level, dd] of Object.entries(PC.DIFF)) {
    const r = banded(dd, tier, skill);
    assert.ok(r.v0 < CEIL, `control, ${level}: the trimmed pace ${r.v0} has room below the ceiling`);
    assert.ok(r.v0 * (1 + r.band) > CEIL, `control, ${level}: the band (${r.band}) would carry it past the ceiling`);
    assert.ok(Math.abs(r.v - CEIL) < 1e-12, `${level}: banded to ${r.v}, want exactly ${CEIL}`);
  }
});
