// physics-hygiene-7676.test.mjs — pins for the #7676 batch (#7613 rows 7-10).
//  1. game.js: the untracked-teleport fallback replaces ds with speed·dt, which never held the
//     contact shove, so it must not take _pushD back out of prog.
//  2. player-forces.js: the fast-path Coulomb bleed was dead (sp = 1 at vAbs >= LOW_YAW_V), so its
//     removal is bit-identical and has no behaviour pin; source pins are ratcheted (assert-match-ratchet).
//  3. brake-cue.js: conditionCapacity refills one result object per state instead of allocating.
//  4. aero-zones.js: spanForTurnPair finds a straight run that ends past `total` and wraps onto [a, b].
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
import { gameSource, GAME_REL } from "../helpers/game-source.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// The progress block of game.js's car step, from the teleport guard through the prog update,
// run as written against a stub car.
function progressBlock() {
  const game = gameSource();
  const i0 = game.indexOf("  const teleportM = 20;");
  const i1 = game.indexOf("else c.prog += (ds = c.speed * dt / hAi);", i0);
  assert.ok(i0 > 0 && i1 > i0, "the teleport guard and the prog update are still in the game step");
  const body = game.slice(i0, i1) + "else c.prog += (ds = c.speed * dt / hAi);\nreturn { dLine, ds, oldS };";
  return vm.runInNewContext(`(function (c, ds, oldS, L, S, M4, wrapS, dt, hAi) {\n${body}\n})`, {}, { filename: absSrc(GAME_REL) });
}
const wrapDelta = (d, L) => { d %= L; if (d > L / 2) d -= L; else if (d < -L / 2) d += L; return d; };
const M4 = { wrapDelta };

test("#7676 1: an untracked teleport banks speed·dt into prog, without taking the shove back out", () => {
  const block = progressBlock();
  const L = 5000, dt = 1 / 60, wrapS = (s) => ((s % L) + L) % L;
  // The player jumped 40 m (projection hop) with a 0.5 m shove banked by collide this step, and the
  // bicycle start does not match: the fallback path.
  const c = { human: true, speed: 60, s: 1040, prog: 2000.5, _pushD: 0.5 };
  const S = { bicycleStartS: 900 };
  block(c, 40, 1000, L, S, M4, wrapS, dt, 1);
  assert.equal(c.prog, 2000.5 + 60 * dt, "prog = banked shove + speed·dt (base took the 0.5 m shove back out)");
});

test("#7676 1: a tracked move still nets the banked shove out of the measured arc", () => {
  const block = progressBlock();
  const L = 5000, dt = 1 / 60, wrapS = (s) => ((s % L) + L) % L;
  const c = { human: true, speed: 60, s: 1040, prog: 2000.5, _pushD: 0.5 };
  const S = { bicycleStartS: 1000.5 };   // start = oldS + shove: the projection really moved 40 m
  block(c, 40, 1000, L, S, M4, wrapS, dt, 1);
  assert.equal(c.prog, 2000.5 + 40 - 0.5);
});

test("#7676 3: conditionCapacity reuses one result object per state", () => {
  const ctx = { window: {}, PhysicsConsts, M4: { clamp }, performance: { now: () => 0 } };
  vm.runInNewContext(read("js/physics/brake-cue.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/physics/brake-cue.js") });
  const pc = { LAT_MAX: 22, BRAKE: 22, DOWNFORCE: 0.65 }, state = {};
  const p = { _cueConditionGrip: 0.5, _cueCornering: 1, _cueBraking: 1 };
  const a = ctx.BrakeCue.conditionCapacity(p, pc, state, 1 / 60);
  const latA = a.lat;
  const b = ctx.BrakeCue.conditionCapacity(p, pc, state, 1 / 60);
  assert.equal(a, b, "same state -> same object, no per-tick allocation");
  assert.ok(b.lat < latA, "and it is refilled with the newer estimate");
  assert.notEqual(ctx.BrakeCue.conditionCapacity(p, pc, {}, 1 / 60), a, "another state owns another object");
});

test("#7676 4: a turn pair whose span starts inside a run that wraps past `total` still resolves", () => {
  const total = 1000;
  // Straight on [900, 1100) (wraps over the line) and [400, 600); bends elsewhere. Sampled every
  // 8 m at cell centres, the runs come out as [896, 1096) and [400, 600).
  const straight = (s) => s >= 900 || s < 100 || (s >= 400 && s < 600);
  const ctx = { window: {}, M4: { clamp }, Tracks: { curvature: (_t, s) => (straight(((s % total) + total) % total) ? 0 : 0.01) } };
  vm.runInNewContext(read("js/physics/aero-zones.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/physics/aero-zones.js") });
  const pairs = ctx.AeroZones.AERO_ZONE_TURNS.cota;
  assert.deepEqual(JSON.parse(JSON.stringify(pairs)), [[11, 12], [20, 1]], "fixture keys on cota's two pairs");
  const turns = new Array(20).fill(0.8);
  turns[10] = 0.02; turns[11] = 0.3;    // T11 -> T12: [20, 300] — only the wrapped tail [20, 96) of the run
  turns[19] = 0.35; turns[0] = 0.65;    // T20 -> T1:  [350, 650] — the [400, 600) run
  const zones = ctx.AeroZones.zonesFor({ total, def: { id: "cota", turns } });
  const near = (v, w) => Math.abs(v - w) < 1e-6;
  assert.equal(zones.length, 2, JSON.stringify(zones));
  const wrapped = zones.find((z) => near(z.start, 20));
  assert.ok(wrapped && near(wrapped.len, 76), `T11 -> T12 is the wrapped tail [20, 96): ${JSON.stringify(zones)}`);
  assert.ok(zones.some((z) => near(z.start, 400) && near(z.len, 200)), JSON.stringify(zones));
});

test("#7676 4: a run that both overlaps [a, b] and wraps back past a keeps both pieces (pr-reviewer on #7836)", () => {
  const total = 1000;
  // One corner on [600, 700); the rest is one straight run, sampled as [696, 1600).
  const ctx = { window: {}, M4: { clamp }, Tracks: { curvature: (_t, s) => { const u = ((s % total) + total) % total; return u >= 600 && u < 700 ? 0.01 : 0; } } };
  vm.runInNewContext(read("js/physics/aero-zones.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/physics/aero-zones.js") });
  const turns = new Array(20).fill(0.5);
  turns[10] = 0.1; turns[11] = 0.8;     // T11 -> T12: [100, 800] — the run at [696, 800) AND its wrapped tail [100, 600)
  turns[19] = 0.72; turns[0] = 0.78;    // T20 -> T1:  [720, 780]
  const zones = ctx.AeroZones.zonesFor({ total, def: { id: "cota", turns } });
  const near = (v, w) => Math.abs(v - w) < 1e-6;
  assert.ok(zones.some((z) => near(z.start, 100) && near(z.len, 700)), `merged span [100, 800): ${JSON.stringify(zones)}`);
  assert.ok(zones.some((z) => near(z.start, 720) && near(z.len, 60)), JSON.stringify(zones));
});
