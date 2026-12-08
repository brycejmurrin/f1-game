// TRAIN-IDLE's act (routines.md §LIGHT 2): the line had no act, so a LIGHT cycle either did nothing or dispatched
// land.yml stale=true on top of a live screen, queueing another ~12 min serial screen in `land-train-screen`.
import test from "node:test";
import assert from "node:assert/strict";
import { stalls, trainIdleAct, printLine, SCREEN_JOB, TRAIN_IDLE_MIN } from "../../tools/ci/land-stall.mjs";

const NOW = Date.parse("2026-12-08T18:30:00Z");
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const car = (n) => ({ number: n, draft: false, labels: [{ name: "land" }], head: { ref: `claude/x-${n}`, sha: `${n}`.repeat(40).slice(0, 40) }, updated_at: ago(5), title: `pr ${n}` });
const recentTrains = [{ number: 9417, head: { ref: "train/20261208T1628" }, created_at: ago(TRAIN_IDLE_MIN + 75), closed_at: ago(TRAIN_IDLE_MIN + 60) }];
const job = (name, status) => ({ name, status, created_at: ago(3) });
const trainLine = (landJobs) => stalls({ open: [car(1), car(2)], recentTrains, landJobs, now: NOW }).find((s) => s.kind === "train");

test("a live merge train screen means wait; none means one stale=true dispatch", () => {
  assert.equal(trainIdleAct([]), "no screen: dispatch ONE land.yml stale=true");
  assert.equal(trainIdleAct([{ runId: 7, job: job(SCREEN_JOB, "completed") }, { runId: 8, job: job("post", "queued") }]),
    "no screen: dispatch ONE land.yml stale=true");
  for (const status of ["queued", "in_progress", "waiting", "pending"]) {
    assert.equal(trainIdleAct([{ runId: 9, job: job(SCREEN_JOB, status) }]), "screen in flight: run 9 — wait, never dispatch", status);
  }
});

test("the TRAIN-IDLE stall carries its act and prints it after an arrow", () => {
  const busy = trainLine([{ runId: 42, job: job(SCREEN_JOB, "in_progress") }]);
  assert.equal(busy.act, "screen in flight: run 42 — wait, never dispatch");
  assert.ok(printLine(busy).startsWith("TRAIN-IDLE ") && printLine(busy).endsWith(" → screen in flight: run 42 — wait, never dispatch"), printLine(busy));
  assert.ok(printLine(trainLine([])).endsWith(" → no screen: dispatch ONE land.yml stale=true"));
  assert.equal(printLine({ kind: "land", line: "LAND-STALL #1 x" }), "LAND-STALL #1 x", "a stall without an act prints as before");
});
