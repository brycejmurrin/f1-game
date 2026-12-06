/* SoftWaiters — the shared blit-generation waiter core.
 * Pins the three behaviours both backend copies had to keep: a timeout
 * splice at indexOf -1, a false waiter re-queued, generation order.
 * Run: node --test tests/unit/soft-waiters.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = path.join(ROOT, "js/render/shared/soft-waiters.js");

function load() {
  const sandbox = { setTimeout, clearTimeout, Promise, Error };
  vm.runInNewContext(
    fs.readFileSync(SRC, "utf8") + "\nthis.SoftWaiters = SoftWaiters;",
    sandbox,
    { filename: absSrc("js/render/shared/soft-waiters.js") },
  );
  return sandbox.SoftWaiters;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("a timeout splices only when indexOf hits; -1 leaves the other waiter", async () => {
  const SoftWaiters = load();
  const waiters = [];
  const decoy = () => false;
  waiters.push(decoy);
  const pending = SoftWaiters.await(waiters, 0, 20);
  // The real waiter was pushed after the decoy. Remove it so the timeout's
  // indexOf is -1: splice(-1, 1) would drop the decoy.
  assert.equal(waiters.length, 2);
  waiters.pop();
  await assert.rejects(pending, /awaitSoftPresent timeout after 20 ms/);
  assert.deepEqual(waiters, [decoy]);

  const frames = [];
  const frameDecoy = () => {};
  frames.push(frameDecoy);
  const frame = SoftWaiters.awaitFrame(frames, 20);
  assert.equal(frames.length, 2);
  frames.pop();
  assert.equal(await frame, "stale");
  assert.deepEqual(frames, [frameDecoy]);
});

test("a timed-out waiter that is still queued is removed and its sibling stays", async () => {
  const SoftWaiters = load();
  const waiters = [];
  const sibling = () => false;
  waiters.push(sibling);
  const pending = SoftWaiters.await(waiters, 0, 20);
  await assert.rejects(pending, /awaitSoftPresent timeout after 20 ms/);
  assert.deepEqual(waiters, [sibling]);
});

test("a waiter that returns false is re-queued; true is dropped; a throw is dropped", () => {
  const SoftWaiters = load();
  const waiters = [];
  const stay = () => false;
  const go = () => true;
  const boom = () => { throw new Error("harness"); };
  waiters.push(boom, stay, go);
  const gen = SoftWaiters.notify(waiters, 4);
  assert.equal(gen, 5);
  assert.deepEqual(waiters, [stay]);
});

test("generation order: waiters run in registration order and resolve only on a newer gen", async () => {
  const SoftWaiters = load();
  const waiters = [];
  const seen = [];
  const first = (gen) => { seen.push(["first", gen]); return false; };
  const second = (gen) => { seen.push(["second", gen]); return gen >= 2; };
  waiters.push(first, second);

  let gen = SoftWaiters.notify(waiters, 0);
  assert.equal(gen, 1);
  assert.deepEqual(seen, [["first", 1], ["second", 1]]);
  assert.deepEqual(waiters, [first, second], "gen 1 keeps both: second has not reached 2");

  gen = SoftWaiters.notify(waiters, gen);
  assert.equal(gen, 2);
  assert.deepEqual(seen, [["first", 1], ["second", 1], ["first", 2], ["second", 2]]);
  assert.deepEqual(waiters, [first], "gen 2 drops second and re-queues first, still in order");

  const early = SoftWaiters.await(waiters, 2, 1000);
  const late = SoftWaiters.await(waiters, 3, 1000);
  gen = SoftWaiters.notify(waiters, gen);
  assert.equal(gen, 3);
  assert.equal(await early, 3, "start 2 resolves on generation 3");
  let lateSettled = false;
  late.then(() => { lateSettled = true; }, () => { lateSettled = true; });
  await delay(0);
  assert.equal(lateSettled, false, "start 3 does not resolve on generation 3");
  gen = SoftWaiters.notify(waiters, gen);
  assert.equal(await late, 4);
  assert.equal(gen, 4);
});

test("drainFrame wakes frame waiters in order and a drained waiter does not go stale", async () => {
  const SoftWaiters = load();
  const frames = [];
  const order = [];
  const a = SoftWaiters.awaitFrame(frames, 1000);
  const b = SoftWaiters.awaitFrame(frames, 1000);
  a.then((v) => order.push(["a", v]));
  b.then((v) => order.push(["b", v]));
  SoftWaiters.drainFrame(frames);
  assert.equal(await a, "frame");
  assert.equal(await b, "frame");
  await delay(0);
  assert.deepEqual(order, [["a", "frame"], ["b", "frame"]]);
  assert.deepEqual(frames, []);
});
