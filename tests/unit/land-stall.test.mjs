// land-stall — retro #7837: the merge-gate `gate` commit status as pr-board reads it (tools/ci/lib/merge-status.mjs,
// F1) and the land stall watchdog (tools/ci/land-stall.mjs, F3). Pure; no network.
import test from "node:test";
import assert from "node:assert/strict";
import { mergeStatus, mergeFlags, mergeLabel, measuredTip, refusedRows, trainBoardable, STALE_MIN } from "../../tools/ci/lib/merge-status.mjs";
import { stalls, footer, gateTrain, staleGateTrain, UNMOVED_MIN, TRAIN_IDLE_MIN, QUEUE_MIN } from "../../tools/ci/land-stall.mjs";
import { evaluate, brief } from "../../tools/ci/pr-board.mjs";

const NOW = Date.parse("2026-12-01T00:50:00Z");
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const TIP = "83e211083cd7aa00000000000000000000000000";
const st = (state, description, min, context = "gate") => ({ context, state, description, created_at: ago(min), target_url: "u" });
const REFUSED = "= merge-gate refused — open=ok hold=ok plan=ok ci=ok config=ok base=ok gen=ok ratchets=ok retest=FAIL";
const MOVED = "= merge-gate waiting — the deploy tip moved since the gate measured 3dc1b245bdb8 (now 76bbda0093fb): re-gating";

test("mergeStatus reads the newest `gate` status only: state word, age, measured tip, refused rows", () => {
  const m = mergeStatus([st("success", "x", 1, "other"), st("pending", MOVED, 30), st("failure", REFUSED, 90)]);
  assert.equal(m.state, "waiting");
  assert.equal(m.tip, "3dc1b245bdb8");
  assert.deepEqual(m.rows, []);
  assert.equal(mergeStatus([]).state, "none");
  assert.deepEqual(mergeStatus([st("failure", REFUSED, 5)]).rows, ["retest"]);
  assert.equal(measuredTip("= merge-gate passed — open=ok pr=#1 sha=abc tip=83e211083cd7"), "83e211083cd7");
  assert.equal(measuredTip("between trusted-rows (76bbda0093fb) and land-gate (83e211083cd7)"), "83e211083cd7");
  assert.deepEqual(refusedRows("gen=FAIL ratchets=FAIL retest=ok"), ["gen", "ratchets"]);
  assert.equal(mergeLabel(mergeStatus([st("pending", MOVED, 90)]), NOW), "waiting 2h @3dc1b245");
});

test("mergeFlags: the 00:50Z board — refused retest, waiting on a moved tip, hours-old pass, arm race", () => {
  const ctx = { deployTip: TIP, land: true, boardable: true, now: NOW };
  assert.deepEqual(mergeFlags(mergeStatus([st("failure", REFUSED, 240)]), ctx), ["REFUSED retest (boards a train)"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("failure", REFUSED, 240)]), { ...ctx, boardable: false }), ["REFUSED retest"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("pending", MOVED, 12)]), ctx), ["STALE 12m measured 3dc1b245, tip 83e21108"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("pending", MOVED, 3)]), ctx), [], "a re-gate in flight is not stale yet");
  assert.deepEqual(mergeFlags(mergeStatus([st("pending", "= merge-gate waiting — train #7806 in flight", STALE_MIN + 1)]), ctx), [`STALE ${STALE_MIN + 1}m`]);
  assert.deepEqual(mergeFlags(mergeStatus([st("success", "= merge-gate passed — ok tip=83e211083cd7", 20)]), ctx), ["ARM-RACE 20m"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("success", "= merge-gate passed — ok tip=83e211083cd7", 20)]), { ...ctx, armed: true }), []);
  assert.deepEqual(mergeFlags(mergeStatus([]), ctx), []);
  const pass = mergeStatus([st("success", "= merge-gate passed — ok tip=83e211083cd7", 40)]);
  assert.deepEqual(mergeFlags(pass, { ...ctx, mergeableState: "clean" }), ["CLEAN-UNARMED 40m"], "replaces STALE and ARM-RACE");
  assert.deepEqual(mergeFlags(pass, { ...ctx, mergeableState: "blocked" }), ["ARM-RACE 40m"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("success", "= merge-gate passed — ok tip=3dc1b245bdb8", 6)]), { ...ctx, mergeableState: "clean" }), ["CLEAN-UNARMED 6m"], "a moved tip");
});

test("trainBoardable mirrors merge-train carCandidates: ready, land, no hold, unarmed, not a train", () => {
  const car = { draft: false, land: true, hold: false, armed: false, branch: "claude/x" };
  assert.equal(trainBoardable(car), true);
  for (const k of [{ draft: true }, { land: false }, { hold: true }, { armed: true }, { branch: "train/1" }]) assert.equal(trainBoardable({ ...car, ...k }), false, JSON.stringify(k));
});

test("pr-board: a `land` row the old board printed `gate=passed → NONE` now shows its refused merge gate", () => {
  const SHA = "a".repeat(40);
  const pr = { number: 7780, title: "t", draft: false, head: { sha: SHA, ref: "claude/x" }, labels: [{ name: "land" }], body: "", auto_merge: null };
  const guards = [{ name: "Structural guards", status: "completed", conclusion: "success", head_sha: SHA }];
  const fullJobs = ["CI", "Selected specs (verdict)", "Per-circuit geometry sweeps", "Smoke (page boots, __apex responds)"].map((name) => ({ name, conclusion: "success" }));
  const runs = [{ id: 1, path: ".github/workflows/ci.yml", status: "completed", conclusion: "success" }];
  const r = evaluate([{ pr, runs, jobs: fullJobs, jobsRunId: 1, checkRuns: guards, statuses: [st("failure", REFUSED, 240)] }], { now: NOW, deployTip: TIP });
  const row = r.rows[0];
  assert.equal(row.ready, "passed");
  assert.equal(row.merge.state, "refused");
  assert.deepEqual(row.mergeFlags, ["REFUSED retest (boards a train)"]);
  assert.equal(row.suggest, "NONE");
  assert.equal(row.why, "labelled land: merge gate refused retest only; the next train re-tests it on the fold (not a sync reason)");
  const out = brief(r, { now: NOW }).split("\n");
  assert.equal(out[0], "#7780 ready+land ci=success ready=passed merge=refused/4h → NONE | aaaaaaa | plan - | - | t | REFUSED retest (boards a train); lease landing | labelled land: merge gate refused retest only; the next train re-tests it on th…");
  assert.equal(out.at(-1), "= pr-board: 1 open (1 NONE); merge gate: 1 REFUSED");
});

test("land-stall: unmoved land PR, idle train with >= 2 cars, queued land.yml job; one line each", () => {
  const pr = (number, extra = {}) => ({ number, title: `pr ${number}`, draft: false, head: { sha: `${number}`, ref: `claude/${number}` }, labels: [{ name: "land" }], updated_at: ago(5), created_at: ago(500), ...extra });
  const open = [pr(1), pr(2), pr(3, { labels: [{ name: "land" }, { name: "hold" }] }), pr(4, { draft: true })];
  const statuses = { 1: [st("failure", REFUSED, UNMOVED_MIN + 30)], 2: [st("pending", MOVED, 10)] };
  const recentTrains = [{ number: 9, head: { ref: "train/abc" }, created_at: ago(TRAIN_IDLE_MIN + 75) }];
  const landJobs = [{ runId: 5, job: { name: "post", status: "queued", created_at: ago(QUEUE_MIN + 4) } }, { runId: 5, job: { name: "arm", status: "queued", created_at: ago(2) } }];
  const s = stalls({ open, statuses, recentTrains, landJobs, now: NOW });
  assert.deepEqual(s.map((x) => x.line), [
    "LAND-STALL #1 unmoved 2h: merge gate refused 2h (retest=FAIL) — pr 1",
    "TRAIN-IDLE 2h: no train opened since " + ago(TRAIN_IDLE_MIN + 75) + " with 2 boardable car(s) (#1 #2); read land.yml train-screen logs for `= merge-train idle`",
    "LAND-QUEUE run 5 \"post\" queued 14m: land.yml control job waiting for a runner",
  ]);
  assert.equal(footer(s), "= land-stall 3 stall(s) (1 land unmoved, 0 clean-unarmed, 0 stale-gate, train idle, 1 queued)");
  const passed = { 1: [st("success", "= merge-gate passed — ok tip=83e211083cd7", 300)] };
  assert.deepEqual(stalls({ open: [pr(1)], statuses: passed, mergeable: { 1: "clean" }, deployTip: TIP, now: NOW }).map((x) => x.line),
    ["CLEAN-UNARMED #1 5h: merge gate passed 5h @83e21108, mergeable clean, not armed — pr 1"], "#7803 #7808: one CLEAN-UNARMED line, no LAND-STALL");
  assert.deepEqual(stalls({ open: [...open, pr(8, { head: { ref: "train/x" } })], statuses, recentTrains, now: NOW }).map((x) => x.kind), ["land"], "an open train is not idle");
  assert.equal(footer([]), "= land-stall none");
});

test("STALE-GATE (#8353 row 1): a land PR whose gate names a closed train gets one STALE-GATE line, not LAND-STALL", () => {
  const FLIGHT = "= merge-gate waiting — train #8301 in flight; this PR boards the next train";
  assert.equal(gateTrain(FLIGHT), 8301);
  assert.equal(gateTrain("= merge-gate refused — open=FAIL (car of open train #90: lands with the train, not alone)"), 90);
  assert.equal(gateTrain(MOVED), null);
  assert.equal(staleGateTrain(mergeStatus([st("pending", FLIGHT, 200)]), new Set([8301])), null, "the train is still open");
  assert.equal(staleGateTrain(mergeStatus([st("pending", FLIGHT, 200)]), new Set()), 8301);
  assert.equal(staleGateTrain(mergeStatus([st("pending", FLIGHT, 200)]), null), null, "unknown open list never flags");
  const pr = (number, extra = {}) => ({ number, title: `pr ${number}`, draft: false, head: { sha: `${number}`, ref: `claude/${number}` }, labels: [{ name: "land" }], updated_at: ago(5), ...extra });
  const statuses = { 1: [st("pending", FLIGHT, 240)], 2: [st("pending", FLIGHT, 240)] };
  const s = stalls({ open: [pr(1), pr(2, { labels: [{ name: "land" }, { name: "hold" }] })], statuses, now: NOW });
  assert.deepEqual(s.map((x) => x.line), ["STALE-GATE #1 train #8301 closed: merge gate waiting 4h still names it; nothing re-gates this PR until land.yml runs again — pr 1"]);
  assert.equal(footer(s), "= land-stall 1 stall(s) (0 land unmoved, 0 clean-unarmed, 1 stale-gate, trains ok, 0 queued)");
  const train = pr(8301, { head: { sha: "t", ref: "train/x" }, labels: [] });
  assert.deepEqual(stalls({ open: [pr(1), train], statuses, now: NOW }).map((x) => x.kind), ["land"], "an open train: the old unmoved rule applies");
  // pr-board flags the same row through the full open list.
  const SHA = "b".repeat(40);
  const row = (open) => evaluate([{ pr: { ...pr(1), head: { sha: SHA, ref: "claude/1" }, body: "", auto_merge: null }, runs: [], checkRuns: [], statuses: statuses[1] }], { now: NOW, openTrains: open }).rows[0];
  assert.equal(row(new Set()).staleGateTrain, 8301);
  assert.ok(row(new Set()).mergeFlags.some((f) => f.startsWith("STALE-GATE #8301")));
  assert.equal(row(new Set([8301])).staleGateTrain, null);
  assert.equal(row(null).staleGateTrain, null);
});
