/* fixed-step.test.mjs — PhysicsConsts.fixedStep is the one bank for tickBody
 * and __apex step()/act() (ApexLobby.simSteps). Pins step count, leftover and
 * the 5-step cap. No game VM.
 *
 * Run: node --test tests/unit/fixed-step.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function load() {
  const ctx = vm.createContext({ Math, Object });
  ctx.window = ctx;
  vm.runInContext(readFileSync(join(ROOT, "js/physics/consts.js"), "utf8"), ctx, { filename: absSrc("js/physics/consts.js") });
  return ctx.PhysicsConsts;
}
const C = load();
const DT = C.FIXED_DT;
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);

test("one FIXED_DT step clears the bank; a half step carries alpha 0.5", () => {
  const bank = { acc: 0 };
  for (let i = 0; i < 3; i++) {
    const r = C.fixedStep(bank, DT, 5, null, "keep");
    assert.equal(r.steps, 1, `call ${i}`);
    assert.equal(r.capped, false);
    assert.equal(r.dropped, 0);
    near(r.leftover, 0, "leftover");
    near(r.alpha, 0, "alpha");
    assert.equal(r.dt, DT);
  }
  const half = C.fixedStep({ acc: 0 }, DT / 2, 5, null, "keep");
  assert.equal(half.steps, 0);
  near(half.leftover, DT / 2, "half leftover");
  near(half.alpha, 0.5, "half alpha");
  const second = C.fixedStep({ acc: half.leftover }, DT / 2, 5, null, "keep");
  assert.equal(second.steps, 1);
  near(second.leftover, 0, "second leftover");
});

test("a carried remainder plus the next dt emits one step and the new fraction", () => {
  const bank = { acc: 0 };
  const a = C.fixedStep(bank, 2.5 * DT, 5, null, "keep");
  assert.equal(a.steps, 2);
  near(a.leftover, 0.5 * DT, "after 2.5");
  near(a.alpha, 0.5, "alpha after 2.5");
  const b = C.fixedStep(bank, 0.6 * DT, 5, null, "keep");
  assert.equal(b.steps, 1);
  near(b.leftover, 0.1 * DT, "after the carry");
  near(b.alpha, 0.1, "alpha after the carry");
  assert.equal(b.capped, false);
});

test("the 5-step cap runs five steps, drops whole backlog, and keeps the sub-step remainder", () => {
  const exact = C.fixedStep({ acc: 0 }, 5 * DT, 5, null, "keep");
  assert.equal(exact.steps, 5);
  assert.equal(exact.capped, false, "five steps exactly is not a stall");
  assert.equal(exact.dropped, 0);
  near(exact.leftover, 0, "exact leftover");

  const six = C.fixedStep({ acc: 0 }, 6 * DT, 5, null, "keep");
  assert.equal(six.steps, 5);
  assert.equal(six.capped, true);
  near(six.dropped, DT, "one whole step dropped");
  near(six.leftover, 0, "no fraction left");
  near(six.alpha, 0, "alpha after an exact drop");

  const stall = C.fixedStep({ acc: 0 }, 8.25 * DT, 5, null, "keep");
  assert.equal(stall.steps, 5);
  assert.equal(stall.capped, true);
  near(stall.dropped, 3 * DT, "three whole steps dropped");
  near(stall.leftover, 0.25 * DT, "quarter step carried");
  near(stall.alpha, 0.25, "stall alpha");

  const lasts = [];
  const flagged = C.fixedStep({ acc: 0 }, 6 * DT, 5, (_i, last) => lasts.push(last), "keep");
  assert.equal(flagged.steps, 5);
  assert.deepEqual(lasts, [false, false, false, false, true]);
});

test("a cap leftover a hair under one step is still dropped, so the next frame does not take it", () => {
  // 0.09 + 0.6/60 floors to 6 steps. Five run; the sixth is a hair under FIXED_DT
  // after a bulk subtract, and the old while-loop still dropped it.
  const bank = { acc: 0 };
  const stall = C.fixedStep(bank, 0.09 + 0.6 * DT, 5, null, "keep");
  assert.equal(stall.steps, 5);
  assert.equal(stall.capped, true);
  near(stall.dropped, DT, "one whole step dropped");
  assert.ok(stall.leftover < 1e-9, "the hair is not carried as a step");
  const next = C.fixedStep(bank, DT, 5, null, "keep");
  assert.equal(next.steps, 1, "the next frame takes the one step it was handed");

  const short = C.fixedStep({ acc: 0 }, 0.155 + 0.7 * DT, 5, null, "keep");
  assert.equal(short.steps, 5);
  assert.equal(short.capped, true);
  near(short.dropped, 5 * DT, "five whole steps dropped");
  assert.ok(short.leftover < 1e-9);

  const MAX = 60 * 60 * 60;
  const cut = C.fixedStep({ acc: 0 }, (MAX + 1) / 60, MAX, null, "drop");
  assert.equal(cut.steps, MAX);
  assert.equal(cut.capped, true);
  assert.equal(cut.leftover, 0, "the hour cap zeros a remainder a hair under one step");
});

test("a whole second is 60 steps, and the hour cap drops the bank instead of carrying it", () => {
  const second = C.fixedStep({ acc: 0 }, 1, 60 * 60 * 60, null, "drop");
  assert.equal(second.steps, 60);
  assert.equal(second.capped, false);
  near(second.leftover, 0, "one second leaves nothing");

  const cut = C.fixedStep({ acc: 0 }, 10 * DT, 5, null, "drop");
  assert.equal(cut.steps, 5);
  assert.equal(cut.capped, true);
  assert.equal(cut.leftover, 0);
  assert.equal(cut.alpha, 0);
  near(cut.dropped, 5 * DT, "the cut remainder is what was zeroed");
});

test("a NaN, Infinity or negative frame is a zero frame and the next normal frame still steps", () => {
  for (const bad of [NaN, Infinity, -Infinity, -1]) {
    const bank = { acc: 0.5 * DT };
    const r = C.fixedStep(bank, bad, 5, null, "keep");
    assert.equal(r.steps, 0, `${bad}: no step`);
    near(r.leftover, 0.5 * DT, `${bad}: bank kept`);
    const n = C.fixedStep(bank, 0.5 * DT, 5, null, "keep");
    assert.equal(n.steps, 1, `${bad}: the next normal frame steps`);
  }
  // a bank already poisoned (older state) recovers too
  const poisoned = { acc: NaN };
  const p = C.fixedStep(poisoned, DT, 5, null, "keep");
  assert.equal(p.steps, 1);
  assert.ok(Number.isFinite(poisoned.acc));
});

test("simSteps banks through fixedStep, and a dt of 0 leaves that bank alone", () => {
  const lobby = readFileSync(join(ROOT, "js/agent/apex-lobby.js"), "utf8");
  const sim = lobby.slice(lobby.indexOf("function simSteps"), lobby.indexOf("function tick("));
  assert.match(sim, /if \(d === 0\) return/);
  assert.ok(sim.indexOf("if (d === 0)") < sim.indexOf("PhysicsConsts.fixedStep"), "a zero dt refreshes and leaves the bank");
  assert.match(sim, /PhysicsConsts\.fixedStep\(stepBank,\s*d \* count,\s*MAX_STEPS,/);
});
