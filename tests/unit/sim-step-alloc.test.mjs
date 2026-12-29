/* sim-step-alloc.test.mjs — per-step garbage the simulation no longer makes, pinned per call.
 *
 * Each row was measured with the interpreter census (sampling heap profiler at 8 B, objects split from 16 B
 * boxed doubles: tools/perf/vm-alloc-census.mjs) and is real garbage on both engines, not V8 double boxing
 * (which JavaScriptCore, Bryce's iPhone, does not make). tests/helpers/alloc-per-call.mjs measures one
 * function in a child Node with a 64 MB semi-space, GC-free, after a warm-up; the pinned numbers are those
 * measurements (before the fix in brackets).
 *
 * Run: node --test tests/unit/sim-step-alloc.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { allocPerCall } from "../helpers/alloc-per-call.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { ROOT } from "../helpers/root.mjs";

const SPORTING = join(ROOT, "js/race/sporting-regs.js"), BAND = join(ROOT, "js/physics/ai-band.js"), MAT4 = join(ROOT, "js/core/mat4.js");   // AiBand binds M4 at eval (#9279)

test("allocation probe distinguishes a warm no-op, retained objects and a collection inside the window", () => {
  const idle = allocPerCall("() => {}");
  assert.equal(idle.gcInside, false);
  assert.equal(idle.bytesPerCall, 0);
  const retained = allocPerCall("(() => { const out = new Array(20000); return i => { out[i] = { i }; }; })()");
  assert.equal(retained.gcInside, false);
  assert.ok(retained.bytesPerCall > 0);
  // Warmup ends at i = 49, so only the measured loop forces this collection.
  const collected = allocPerCall("i => { if (i === 100) gc(); }", { warm: 50 });
  assert.equal(collected.gcInside, true);
});

test("SportingRegs pass watch: 0 B per tick on a 20-car field, caution on and off (was 201 B: Set#clear + re-grow)", () => {
  const r = allocPerCall(`(() => {
    const w = SportingRegs.createPassWatch(5), f = [];
    for (let i = 0; i < 20; i++) f.push({ id: i, prog: 100 * i + 0.5, lap: 1, retired: false, finished: false, pitState: "none" });
    const p = f[7];
    return (i) => w.tick(p, f, (i >> 6) & 1 ? 2 : 0, 1 / 60);
  })()`, { prelude: [SPORTING] });
  assert.equal(r.gcInside, false, "a GC landed inside the window: the measurement is void");
  assert.equal(r.bytesPerCall, 0, `pass watch allocates ${r.bytes} B over 20000 ticks`);
});

test("AiBand catch-up: factor(ctx) + applyVmax(…, out) on a reused ctx allocate 0 B per AI car (was 2 objects)", () => {
  const r = allocPerCall(`(() => {
    AiBand.setMode("catchup");
    const ctx = { leadProg: 0.5, carProg: 0.5, trackTotal: 5793.5, raceT: 30.5, launchT0: 0.5, bandAuth: 0.25 }, out = { vmax: 0.5, bandNow: 0.5 };
    let last = null;   // the answer escapes, as in updateCar (an unused one is escape-analysed away); a let double would box
    return (i) => { ctx.leadProg = 1200.5 + (i & 255); ctx.carProg = 900.25 + (i & 127); last = AiBand.applyVmax(80.5, AiBand.factor(ctx), 0.9, 1.08, out); };
  })()`, { prelude: [MAT4, BAND] });
  assert.equal(r.gcInside, false, "a GC landed inside the window: the measurement is void");
  assert.equal(r.bytesPerCall, 0, `catch-up band allocates ${r.bytes} B over 20000 calls`);
  // The per-step caller must take the out path: no ctx literal, the shared out object. The band stage moved from
  // game.js updateCar into AiPace.pre (#7258), which owns the reused ctx (_bc) and out (_out).
  const src = readFileSync(join(ROOT, "js/physics/ai-pace.js"), "utf8");
  const site = src.slice(src.indexOf("if (P.lead)"), src.indexOf("} else c._bandNow = 0;"));
  assert.ok(site.includes("const bc = _bc;") && site.includes("AiBand.factor(bc)"), "AiPace.pre must pass the reused _bc to AiBand.factor");
  assert.ok(site.includes("P.ceil, _out)"), "AiPace.pre must pass the reused _out to AiBand.applyVmax");
  assert.ok(gameSource().includes("vmax = AiPace.pre(c, vmax, P)"), "game.js updateCar must call AiPace.pre for the band");
});

// #15031: cars.some's arrow captured `c`, so V8 allocated updateCarAdvance's Context on every car every substep
// (874 B/substep with 22 cars on monza). The indexed helper keeps the same hypot predicate and allocates no Context.
test("updateCarAdvance holds no nested arrow; rescueCarNear matches the old some() predicate (#15031)", () => {
  const src = gameSource();
  const adv0 = src.indexOf("function updateCarAdvance(");
  const adv1 = src.indexOf("\nfunction rescuePlayer(", adv0);
  assert.ok(adv0 >= 0 && adv1 > adv0, "updateCarAdvance body extracted");
  const body = src.slice(adv0, adv1);
  if (body.includes("=>")) assert.fail("updateCarAdvance must not nest an arrow (V8 Context at entry)");
  if (body.includes(".some(")) assert.fail("the rescue near-car scan is no longer Array#some");
  if (!body.includes("rescueCarNear(c, cars, track.total)")) assert.fail("updateCarAdvance calls the indexed helper");
  const h0 = src.indexOf("function rescueCarNear(");
  const h1 = src.indexOf("\nfunction updateCarAdvance(", h0);
  assert.ok(h0 >= 0 && h1 > h0, "rescueCarNear sits immediately above updateCarAdvance");
  const helper = src.slice(h0, h1);
  if (helper.includes("=>")) assert.fail("rescueCarNear is an indexed loop, not a closure");
  const L = 1000;
  const wrapS = (s) => ((s % L) + L) % L;
  const rescueCarNear = vm.runInNewContext(helper + "\nrescueCarNear;", { wrapS, Math }, { filename: "vm-grab" });
  const c = { prog: 100, x: 0, finished: false };
  const far = { prog: 400, x: 0, finished: false, _snapProg: 400, _snapX: 0 };
  const near = { prog: 103, x: 1, finished: false, _snapProg: 103, _snapX: 1 };
  const done = { prog: 101, x: 0, finished: true, _snapProg: 101, _snapX: 0 };
  const oldNear = (cars) => cars.some((o) => o !== c && !o.finished && Math.hypot(wrapS(o._snapProg - c.prog + L / 2) - L / 2, o._snapX - c.x) < 8);
  for (const cars of [[c], [c, far], [c, near], [c, done], [c, far, near], [c, done, far]]) {
    assert.equal(rescueCarNear(c, cars, L), oldNear(cars), JSON.stringify(cars.map((o) => o.prog)));
  }
});
