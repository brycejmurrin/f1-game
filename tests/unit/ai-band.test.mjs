/* AiBand unit tests — pure pace-mode helpers, no browser.
   Run: node --test tests/unit/ai-band.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";


// `const AiBand` lands in the context's global LEXICAL scope, not on the
// global object — read it back by evaluating its name (same as ai-drive).
function load() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite });
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });   // AiBand binds M4.clamp/lerp at eval (#9279)
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-band.js"), "utf8"), ctx,
    { filename: absSrc("js/physics/ai-band.js") });
  return vm.runInContext("AiBand", ctx);
}

const AiBand = load();

test("normalize keeps known modes and defaults unknowns to scripted", () => {
  assert.equal(AiBand._t.normalize("scripted"), "scripted");
  assert.equal(AiBand._t.normalize("catchup"), "catchup");
  assert.equal(AiBand._t.normalize("rubber"), "scripted");
  assert.equal(AiBand._t.normalize(null), "scripted");
  assert.equal(AiBand._t.normalize(""), "scripted");
});

test("scripted mode never bands even when the human is hundreds of metres ahead", () => {
  const f = AiBand.factor({
    mode: "scripted",
    leadProg: 1000,
    carProg: 200,
    trackTotal: 5793,
    raceT: 60,
    launchT0: 0,
    bandAuth: 0.18,
  });
  assert.equal(f, 0);
});

test("catchup bands when the human is ahead inside half a lap", () => {
  const f = AiBand.factor({
    mode: "catchup",
    leadProg: 800,
    carProg: 200,
    trackTotal: 5793,
    raceT: 60,
    launchT0: 0,
    bandAuth: 0.08,
  });
  assert.ok(f > 0, "expected a positive catch-up factor");
  assert.ok(f <= 0.08, "must not exceed DIFF.band");
  assert.ok(Math.abs(f - (600 / 700) * 0.08) < 1e-9);
});

test("catchup stays quiet off the start line", () => {
  assert.equal(AiBand.factor({
    mode: "catchup", raceT: 4, launchT0: 0,
    leadProg: 800, carProg: 200, trackTotal: 5793, bandAuth: 0.08,
  }), 0);
});

test("catchup stays quiet once lapped", () => {
  assert.equal(AiBand.factor({
    mode: "catchup", raceT: 60, launchT0: 0,
    leadProg: 6000, carProg: 100, trackTotal: 5793, bandAuth: 0.08,
  }), 0);
});

// #5900: the cut-off was half a lap, so CATCH-UP gave nothing to the cars that most needed it and
// spread the field. Past GAP_REF_M the factor saturates at bandAuth until the car is lapped.
test("catchup saturates for a car more than half a lap back, short of a full lap", () => {
  const ctx = { mode: "catchup", raceT: 60, launchT0: 0, carProg: 100, trackTotal: 5793, bandAuth: 0.08 };
  assert.equal(AiBand.factor({ ...ctx, leadProg: 100 + 5793 * 0.6 }), 0.08);
  assert.equal(AiBand.factor({ ...ctx, leadProg: 100 + 5793 * 0.99 }), 0.08);
  assert.equal(AiBand.factor({ ...ctx, leadProg: 100 + 5793 }), 0, "a full lap down is lapped: no band");
});

test("catchup never slows an AI ahead of the human (forward band is off)", () => {
  assert.equal(AiBand.factor({
    mode: "catchup", raceT: 60, launchT0: 0,
    leadProg: 200, carProg: 800, trackTotal: 5793, bandAuth: 0.08,
  }), 0);
});

test("catchup saturates at bandAuth past GAP_REF_M", () => {
  assert.equal(AiBand.factor({
    mode: "catchup", raceT: 60, launchT0: 0,
    leadProg: 2000, carProg: 200, trackTotal: 5793, bandAuth: 0.18,
  }), 0.18);
});

test("applyVmax is a no-op at factor 0", () => {
  const r = AiBand.applyVmax(72, 0, 0.9, 1);
  assert.equal(r.vmax, 72);
  assert.equal(r.bandNow, 0);
});

// #14976 R19: every other check is an upper bound, which a band that adds nothing also passes.
test("applyVmax raises vmax by the factor, up to the ceiling", () => {
  assert.ok(Math.abs(AiBand.applyVmax(70, 0.05, 0.9, 1).vmax - 73.5) < 1e-9, "below the ceiling: the whole 5 %");
  assert.ok(Math.abs(AiBand.applyVmax(70, 0.18, 0.9, 1).vmax - 70 / 0.9) < 1e-9, "18 % is cut to the 1 / 0.9 the ceiling leaves");
  assert.equal(AiBand.applyVmax(70, 0.18, 1, 1).vmax, 70, "a car already at the ceiling gains nothing");
});

test("applyVmax caps a banded easy car at BAND_CEIL", () => {
  const paceScale = 0.95 * 0.96;   // the easy row's ai x corner (#6565 AI1; was 0.851 x 0.97)
  const r = AiBand.applyVmax(70, 0.18, paceScale, 1);
  assert.ok(r.vmax <= 70 * (1 / paceScale) + 1e-9);
  assert.equal(r.bandNow, 0.18);
});

test("AI PACE row is injected — no static shell id in index.html", () => {
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  assert.equal(/id="rs-aipace"/.test(html), false,
    "AI PACE controls are injected — they must not add shellNodes");
});

// #7883 R6: the ONE difficulty-row lookup. An imported settings file can carry any string; it reads NORMAL.
test("PhysicsConsts.diffRow returns the named row and falls back to NORMAL for an unknown key", () => {
  const ctx = vm.createContext({ Math, Object, Array, Number });
  ctx.window = ctx;
  vm.runInContext(readFileSync(join(ROOT, "js/physics/consts.js"), "utf8"), ctx, { filename: absSrc("js/physics/consts.js") });
  const PC = ctx.PhysicsConsts;
  for (const k of ["easy", "normal", "hard"]) assert.equal(PC.diffRow(k), PC.DIFF[k]);
  for (const k of ["bogus", undefined, null, ""]) assert.equal(PC.diffRow(k), PC.DIFF.normal);
});
