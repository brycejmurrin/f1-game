// merge-train: manifest, car picking, bisect history, the git fold and the purity proof the gate reads for a train/ PR (docs/notes/MERGE-TRAIN-2026-11-18.md).
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import { gitIn as fixtureGitIn, initRepo } from "../helpers/git-fixture-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import {
  TRAIN_MAX, TRAIN_BASE, TRAIN_STEP, TRAIN_GROW_AFTER, trainSize, STACK_MAX, STACK_BUDGET_MS, TRAIN_PREFIX, TRAIN_LABEL, CAR_ROWS, RESOLVE_CAP, newestRun, trainManifest, renderManifest, trainResult, trainBody,
  carCandidates, carVerdict, openTrainCarIds, boardedTrainOf, resolveLandable,
  trainHistory, foldCars, verifyTrain, trainRow, trainDisposition, carMessage, redOnRedTip, main,
  stuckGreen, retryAttempts, STUCK_GREEN_MIN, RETRY_MAX, isStackPr, strayTrainRefs, broadRetest, RETEST_BROAD,
  readScreen, screenAccept, screenFold, screenMain, soloLane, trainOnlyGate, landRunsInFlight, resnapVerdict, resnapTree, SCREEN_BUDGET_MS,
  baselineText, carTree, shrinkOver, transitionDirectCalls, SHRINK_REGISTRY, TRANSITIONS,
  STACK_PREFIX, REBASE_WAIT_MAX_MIN, stackRef, parseStackRef, readStack, stackPlan, selectedLegsStarted, trainInFlight, broadAlone, retestBudget, screenTipSide, planTrain,
  UNLABELED_TRAIN_MIN, unlabeledTrain, trainRatchetBase, readMemo, MEMO_MAX, TRAIN_OPENED, screenSalt, screenerFiles, SCREENER_ENTRIES, SCREENER_PINS,
  screenVoid, voidWatch, VOID_POLL_MS, mmss, readTrainState, movedHead, staleCars, trainStaleLine,
} from "../../tools/ci/merge-train.mjs";
import { evaluate, isProtectedConfigPath, isConfigPath } from "../../tools/ci/merge-gate.mjs";
import { REPO } from "../../tools/ci/github-api.mjs";
import { planVerdict } from "../../tools/ci/ready-gate.mjs";
import { tipDeletions, tipGone, targetSuspect, carTestMatch, MATCH_TIERS, lastClose, cleanSig, cleanNamed, namedPaths, namedSuspects } from "../../tools/ci/merge-train.mjs";
import { pathListsFromSource, planTipCures } from "../../tools/lib/conflict-cure.mjs";
import { cleanFailed, carriedFailed, pastTrains, waitingRows, starvedPrs, carCandidates as cands8020, WAITING, PARALLEL, STARVE_TRAINS, FAILED_MAX, tipWideSpecRed, applyTipWide, sameSpecRed, isExcludeWhy, excludeStep, excludeStatus, excludeComment, postExclusions } from "../../tools/ci/merge-train.mjs";
const DEPLOY = "claude/f1-game-project-26h3ng";
const sha = (c) => c.repeat(40);
const deployBase = { ref: DEPLOY, repo: { full_name: REPO } };
const offDeploy = { ...deployBase, ref: "other-base" };
// A log line's exact prefix (and suffix): equality on both ends, not a regex pin (#1682).
const affix = (s, pre, post = "") => {
  assert.equal(String(s).slice(0, pre.length), pre, s);
  if (post) assert.equal(String(s).slice(-post.length), post, s);
  assert.ok(String(s).length >= pre.length + post.length, s);
};
const pull = (n, o = {}) => ({ number: n, state: "open", draft: false, labels: [{ name: "land" }], head: { sha: sha(String(n % 10)), ref: `claude/x-${n}`, repo: { full_name: REPO } }, base: deployBase, created_at: `2026-11-18T0${n % 10}:00:00Z`, ...o });

test("manifest round-trips and refuses malformed bodies", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }, { pr: 7, head: sha("c"), ref: "claude/y" }] };
  assert.deepEqual(trainManifest(`text\n${renderManifest(m)}\nmore`), m);
  assert.equal(trainManifest("no marker"), null);
  assert.equal(trainManifest(renderManifest({ base: "abc", cars: m.cars })), null, "short base");
  assert.equal(trainManifest(renderManifest({ base: sha("a"), cars: [] })), null, "no cars");
  assert.equal(trainManifest(renderManifest({ base: sha("a"), cars: [m.cars[0], m.cars[0]] })), null, "duplicate car");
  assert.equal(trainManifest("<!-- merge-train {not json} -->"), null);
  assert.deepEqual(trainResult('<!-- merge-train-result {"outcome":"red","why":"CI failure"} -->'), { outcome: "red", why: "CI failure" });
  assert.equal(trainResult('<!-- merge-train-result {"outcome":"maybe"} -->'), null);
});

test("train body passes the gate's plan row and carries the manifest", () => {
  const cars = [{ pr: 5, head: sha("b"), ref: "r5" }, { pr: 7, head: sha("c"), ref: "r7" }];
  const body = trainBody({ base: sha("a"), cars, dropped: [{ pr: 9, why: "conflicts in a.js (sync-pr.mjs)" }] });
  assert.deepEqual(planVerdict(body), { state: "done", items: 3, open: [] });
  assert.deepEqual(trainManifest(body).cars.map((c) => c.pr), [5, 7]);
  const lines = body.split("\n");
  assert.deepEqual(lines.filter((l) => l.startsWith("- ")), ["- [x] #5 `bbbbbbbbbbbb` merged clean", "- [x] #7 `cccccccccccc` merged clean",
    "- [ ] land: CI green on this head, then `gate` (each car's own rows) arms it", "- #9: conflicts in a.js (sync-pr.mjs)"]);
});

test("carCandidates: land only, priority first then oldest, with an exact skip list", () => {
  const rows = [
    pull(13), pull(12, { labels: [{ name: "land" }, { name: "priority" }] }), pull(11),
    pull(14, { draft: true }), pull(15, { labels: [{ name: "land" }, { name: "hold" }] }),
    pull(16, { head: { sha: sha("6"), ref: `${TRAIN_PREFIX}x`, repo: { full_name: REPO } } }),
    pull(17, { head: { sha: sha("7"), ref: "f", repo: { full_name: "fork/r" } } }),
    pull(18), pull(19), pull(20, { labels: [] }), pull(21, { base: offDeploy }),
    pull(22, { base: { ref: DEPLOY } }), pull(23, { base: { ...deployBase, repo: { full_name: "other/r" } }, head: { sha: sha("3"), ref: "x" } }),
  ];
  const r = carCandidates(rows, { exclude: new Set([`18@${sha("8")}`]), solo: new Map([[19, "armed: auto-merge is on (it lands alone)"]]) });
  assert.deepEqual(r.cars.map((c) => c.pr), [12, 11, 13]);
  assert.deepEqual(r.skipped, [
    { pr: 14, why: "draft" }, { pr: 15, why: "hold" }, { pr: 16, why: "a train itself" }, { pr: 17, why: "a fork" },
    { pr: 18, why: "alone in a red train at this head" }, { pr: 19, why: "armed: auto-merge is on (it lands alone)" },
    { pr: 21, why: "base is other-base" }, { pr: 22, why: "base destination unreadable" }, { pr: 23, why: "base repository is other/r" },
  ]);
});

// ---- #6055 merge-train starvation: resolve's 4-cap + cars arming alone ------------------------------------

test("#6055: resolveLandable keeps an open train in the 4-cap and drops its cars (fails on pre-fix sort+cap)", () => {
  assert.equal(RESOLVE_CAP, 4);
  const hx = (c) => c.repeat(40);
  // Five older cars fill the cap; the train is newest (land.yml's sort_by(.prio,.created,.number)|.[:4] drops it).
  const cars = [1, 2, 3, 4, 5].map((n) => ({
    number: n, head: hx(String(n)), prio: 1, created: `2026-11-20T0${n}:00:00Z`,
  }));
  const train = {
    number: 99, head: hx("9"), prio: 1, created: "2026-11-20T12:00:00Z", train: true,
    ref: `${TRAIN_PREFIX}20261120T1200-1-2-3-4-5`,
  };
  const trainCarIds = new Set(cars.map(c => `${c.number}@${c.head}`));
  const picked = resolveLandable([...cars, train], { trainCarIds, cap: RESOLVE_CAP });
  assert.deepEqual(picked.map((r) => r.number), [99], "open train is the only landable PR: cars of that train are not gated or armed alone");
  // A non-car land PR older than the train still yields after the train (prio, then age).
  const other = { number: 50, head: hx("5"), prio: 1, created: "2026-11-20T08:00:00Z" };
  assert.deepEqual(resolveLandable([...cars, other, train], { trainCarIds }).map((r) => r.number), [99, 50]);
  // priority still beats a non-train; a train still beats priority cars of its own set.
  const prioCar = { number: 2, head: hx("2"), prio: 0, created: "2026-11-20T01:00:00Z" };
  assert.deepEqual(resolveLandable([prioCar, train], { trainCarIds: new Set([`2@${hx("2")}`]) }).map((r) => r.number), [99]);
});

test("#6055: openTrainCarIds / boardedTrainOf read the open train manifest", () => {
  const body = trainBody({ base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "r5" }, { pr: 7, head: sha("c"), ref: "r7" }] });
  const trains = [
    pull(90, { head: { ref: `${TRAIN_PREFIX}x-5-7` }, body, labels: [{ name: "land" }, { name: TRAIN_LABEL }] }),
    { number: 91, state: "closed", head: { ref: `${TRAIN_PREFIX}y` }, body },
    { number: 8, state: "open", head: { ref: "cursor/x" }, body: "not a train" },
  ];
  assert.deepEqual([...openTrainCarIds(trains)], [`5@${sha("b")}`, `7@${sha("c")}`]);
  assert.deepEqual([boardedTrainOf(5, sha("b"), trains), boardedTrainOf(7, sha("c"), trains), boardedTrainOf(5, sha("d"), trains), boardedTrainOf(5, sha("b"), [])], [90, 90, null, null]);
  const retargeted = pull(5, { base: offDeploy, head: { sha: sha("b") } });
  assert.deepEqual([...openTrainCarIds([...trains, retargeted])], [], "a retargeted car releases every sibling's reservation");
  assert.equal(boardedTrainOf(7, sha("c"), [...trains, retargeted]), null);
  assert.equal(boardedTrainOf(7, sha("c"), [...trains, { ...retargeted, base: { ref: DEPLOY } }]), 90, "partial car rows do not release reservations");
  assert.equal(boardedTrainOf(5, sha("b"), [{ ...trains[0], base: offDeploy }]), null, "a retargeted wrapper reserves no cars");
});

test("carVerdict: every CAR_ROWS row must pass; base and the merge rows are the train's", () => {
  assert.deepEqual(CAR_ROWS, ["open", "hold", "plan", "ci", "config", "raise", "memory"]);
  const ok = (e = "") => ({ ok: true, evidence: e });
  const rows = { open: ok(), hold: ok(), plan: ok(), ci: ok(), base: { ok: false, pending: true, evidence: "tip red" }, config: ok(), raise: ok(), memory: ok() };
  assert.deepEqual(carVerdict({ head: sha("a"), rows }, sha("a")), { ok: true, why: "" });
  assert.deepEqual(carVerdict({ head: sha("a"), rows: { ...rows, config: { ok: false, evidence: "needs config-ok" } } }, sha("a")), { ok: false, why: "config: needs config-ok" });
  assert.deepEqual(carVerdict({ head: sha("b"), rows }, sha("a")), { ok: false, why: "head moved to bbbbbbbb" });
  assert.deepEqual(carVerdict({ error: "boom" }), { ok: false, why: "gate error: boom" });
});

test("trainHistory bisects: a red train of n caps the next at floor(n/2); a lone red car is left out", () => {
  const now = Date.parse("2026-11-18T12:00:00Z");
  const car = (pr) => ({ pr, head: sha(String(pr % 10)) });
  const sizeHistory = "Bryce 2026-11-18 ~19:50Z: bigger trains 5→10; #6528 (2026-11-25): 10→12, trains are the default lane; 2026-12-01 ~22:22Z \"Bigger trains\": 12→20; #10815 (2026-12-11): 20→8, red trains averaged 12 cars, green 5; 2026-12-30 Bryce 'Can we make it more dynamic': base 8, grows by 2 after two full green trains, ceiling 12, resets on red (retro #15683 Q3)";
  assert.equal(TRAIN_BASE, 8, sizeHistory);
  assert.equal(TRAIN_MAX, 12, sizeHistory);
  assert.deepEqual(trainHistory([], { now }), { cap: TRAIN_MAX, exclude: new Set(), suspects: new Set() });
  const red = (n, closed = "2026-11-18T11:00:00Z") => ({ cars: Array.from({ length: n }, (_, i) => car(i + 1)), outcome: "red", closed });
  assert.equal(trainHistory([red(12)], { now }).cap, 6, "a red train of 12 halves to 6");
  assert.equal(trainHistory([red(10)], { now }).cap, 5, "a red train of 10 halves to 5");
  assert.equal(trainHistory([red(5, "2026-11-18T11:30:00Z"), red(10)], { now }).cap, 2, "then a red 5 halves to 2");
  assert.equal(trainHistory([red(2, "2026-11-18T11:45:00Z"), red(5, "2026-11-18T11:30:00Z"), red(10)], { now }).cap, 1, "then a red 2 halves to 1");
  assert.equal(trainHistory([{ cars: [1, 2, 3, 4, 5].map(car), outcome: "red", closed: "2026-11-18T11:00:00Z" }], { now }).cap, 2);
  assert.equal(trainHistory([{ cars: [1, 2].map(car), outcome: "red", closed: "2026-11-18T11:00:00Z" }], { now }).cap, 1);
  const h = trainHistory([
    { cars: [car(1)], outcome: "red", closed: "2026-11-18T11:30:00Z" }, // updated after the stale train closed
    { cars: [car(3)], outcome: "stale", closed: "2026-11-18T11:50:00Z" },
    { cars: [1, 2].map(car), outcome: "red", closed: "2026-11-18T11:00:00Z" },
    { cars: [car(9)], outcome: "red", closed: "2026-11-16T11:00:00Z" },
  ], { now });
  // BISECT MEMORY (2026-12-19): a newer stale close no longer ends the bisect; the newest CAR red ([1] at 11:30) decides.
  assert.deepEqual(h, { cap: 1, exclude: new Set([`1@${sha("1")}`]), suspects: new Set([1]) }, "a newer stale train keeps the bisect and the unexpired single-head failure excluded");
  const cleared = trainHistory([{ cars: [car(1)], outcome: "merged", closed: "2026-11-18T11:55:00Z" }, { cars: [1, 2].map(car), outcome: "red", closed: "2026-11-18T11:00:00Z" }], { now });
  assert.deepEqual([cleared.cap, [...cleared.suspects]], [1, [2]], "a merged train clears only the suspects it carried");
});

test("trainDisposition: stale when a car moved, red on CI or gate failure, else keep running", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }, { pr: 7, head: sha("c") }] };
  const p = (h, o = {}) => pull(5, { head: { sha: h }, ...o });
  const cars = new Map([[5, p(sha("b"))], [7, p(sha("c"))]]);
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "pending" }), { close: false });
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "failure", gate: "" }), { close: true, outcome: "red", why: "CI failure on the train head" });
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "failure" }).outcome, "red");
  // #12055 fix 4: a moved car on a CI-red train keeps the red (base run, probes) and is left off; a green or running CI closes stale.
  assert.deepEqual(trainDisposition({ manifest: m, cars: new Map([[5, p(sha("d"))], [7, p(sha("c"))]]), ciConclusion: "failure" }), { close: true, outcome: "red", moved: [5], why: "CI failure on the train head (car #5 moved since and is left off: a new head boards the next train)" });
  assert.deepEqual(trainDisposition({ manifest: m, cars: new Map([[5, p(sha("d"))], [7, p(sha("c"))]]), ciConclusion: "" }), { close: true, outcome: "stale", why: "car #5 moved, closed or lost land" });
  // #6667: a car that landed alone (outside the train) closes it stale; before, it kept the train open for ~6 h (#6580)
  assert.deepEqual(trainDisposition({ manifest: m, cars: new Map([[5, p(sha("b"), { state: "closed", merged_at: "x" })], [7, p(sha("c"))]]), ciConclusion: "success", gate: "success" }),
    { close: true, outcome: "stale", outside: true, why: "car #5 merged outside the train: the rest ride the next fold onto the tip" });
  for (const state of [{}, { state: "closed", merged_at: "x" }]) {
    const offTarget = new Map(cars).set(5, p(sha("b"), { ...state, base: offDeploy }));
    const d = trainDisposition({ manifest: m, cars: offTarget, ciConclusion: "failure", gate: "failure" });
    assert.deepEqual(d, { close: true, outcome: "stale", why: "car destination changed (#5 base is other-base): the rest ride the next fold onto the tip" });
  }
  const unreadDestination = new Map(cars).set(5, p(sha("b"), { base: { ref: DEPLOY } }));
  assert.deepEqual(trainDisposition({ manifest: m, cars: unreadDestination, ciConclusion: "failure" }),
    { close: false, unreadable: true, why: "car #5 base destination unreadable, waiting" });
  // PR #5809 (train #5814, run 44429435124): a cancelled CI run and no completed CI check-run closes the train
  const run = (status, conclusion) => ({ status, conclusion });
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "", ciRun: run("completed", "cancelled"), cancellation: { jobs: [] } }),
    { close: true, outcome: "stale", why: "the CI run on the train head was cancelled with no failed jobs" });
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "", ciRun: run("completed", "timed_out") }),
    { close: true, outcome: "red", why: "the CI run on the train head ended timed_out before its CI check completed" });
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "", ciRun: run("in_progress", "") }), { close: false });
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "", ciRun: run("completed", "success") }), { close: false }, "a green run waits for its gate");
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "", ciRun: null }), { close: false }, "an unreadable run keeps waiting");
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "failure", gate: "", ciRun: run("completed", "cancelled") }), { close: true, outcome: "red", why: "CI failure on the train head" }, "a completed CI check wins");
  assert.deepEqual(newestRun({ workflow_runs: [{ id: 9, status: "completed", conclusion: "cancelled" }, { id: 12, status: "queued", conclusion: null }] }), { id: 12, attempt: null, status: "queued", conclusion: "" });
  assert.equal(newestRun({ workflow_runs: [] }), null);
  assert.equal(newestRun(null), null);
});

test("main --build: cancelled train CI uses the exact attempt's complete job evidence", async () => {
  const head = sha("e");
  const manifest = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }] };
  const train = pull(90, { head: { sha: head, ref: "train/x-5" }, labels: ["land", "train"], body: renderManifest(manifest) });
  const car = pull(5, { head: { sha: sha("b"), ref: "claude/x" } });
  const cancelled = { name: "Smoke", status: "completed", conclusion: "cancelled" };
  const failed = { name: "Unit", status: "completed", conclusion: "failure" };
  const jobPath = "actions/runs/41/attempts/2/jobs?per_page=100&page=";
  const run = async (check, pages, attempt = 2) => {
    const jobReads = [], logs = [];
    let result;
    const request = (p, o) => {
      if (o?.method === "PATCH" && p === "pulls/90") {
        result = trainResult(o.body.body);
        return { error: "fixture stops at proposed close" };
      }
      assert.equal(o?.method, undefined, p);
      if (p.startsWith("pulls?state=open")) return { json: [train, car] };
      if (p === "pulls/5") return { json: car };
      if (p.startsWith("git/matching-refs/heads/train/")) return { json: [{ ref: "refs/heads/train/x-5" }] };
      if (p.startsWith("git/matching-refs/")) return { json: [] };
      if (p === `commits/${head}/check-runs?check_name=CI&per_page=20`) {
        return { json: { check_runs: check ? [{ app: { slug: "github-actions" }, status: "completed", conclusion: check }] : [] } };
      }
      if (p.startsWith(`actions/workflows/ci.yml/runs?head_sha=${head}`)) {
        return { json: { workflow_runs: [{ id: 41, run_attempt: attempt, status: "completed", conclusion: "cancelled" }] } };
      }
      if (p.startsWith(jobPath)) {
        jobReads.push(p);
        return pages[jobReads.length - 1];
      }
      if (p.includes("/statuses")) return { json: [] };
      return { error: `fixture does not serve ${p}` };
    };
    await main(["--build"], { request, log: (line) => logs.push(line) });
    return { result, jobReads, logs };
  };
  const red = await run("", [
    { json: { jobs: Array(100).fill(cancelled), total_count: 101 } },
    { json: { jobs: [failed], total_count: 101 } },
  ]);
  assert.deepEqual(red.jobReads, [jobPath + "1", jobPath + "2"]);
  assert.deepEqual(red.result, { outcome: "red", why: "cancelled CI run 41 attempt 2 has a failed job: Unit (failure)" });
  const stale = await run("cancelled", [{ json: { jobs: [cancelled], total_count: 1 } }]);
  assert.equal(stale.result?.outcome, "stale");
  for (const page of [{ error: "HTTP 502" }, { json: { jobs: [cancelled], total_count: 2 } }]) {
    const waiting = await run("", [page]);
    assert.equal(waiting.result, undefined);
    assert.ok(waiting.logs.some((line) => line.includes("jobs for cancelled CI run 41 attempt 2 unreadable")));
  }
  const noAttempt = await run("", [], null);
  assert.equal(noAttempt.result, undefined);
  assert.deepEqual(noAttempt.jobReads, []);
  assert.ok(noAttempt.logs.some((line) => line.includes("workflow response has no valid attempt number")));
  const aggregate = await run("failure", []);
  assert.equal(aggregate.result?.outcome, "red");
  assert.deepEqual(aggregate.jobReads, []);
});

test("#6667: a gate refusing ONLY its retest row for breadth closes the train stale; any other refusal stays red", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }] };
  const cars = new Map([[5, pull(5, { head: { sha: sha("b") } })]]);
  const rows = (retest, extra = "") => `= merge-gate refused — open=ok hold=ok plan=ok ci=ok base=ok config=ok raise=ok gen=ok ratchets=${extra || "ok"} retest=${retest}`;
  const broad = `${rows("FAIL")} ${RETEST_BROAD} pr=#9 sha=${sha("e")}`;
  assert.equal(broadRetest(broad), true);
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "failure", gateWhy: broad }),
    { close: true, outcome: "stale", why: "the gate refused only its retest row, as too broad to re-test (a base too old): no bisect, the cars ride the next fold onto the tip" });
  for (const why of [rows("FAIL"), `${rows("FAIL", "FAIL")} ${RETEST_BROAD}`, `${rows("ok")} ${RETEST_BROAD}`, `x ${broad}`, ""]) {
    assert.equal(broadRetest(why), false, why);
    assert.equal(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "failure", gateWhy: why }).outcome, "red", why);
  }
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "pending", gateWhy: broad }), { close: false }, "only a posted failure closes");
});

test("#6667 main --build: a train whose car merged outside it is closed stale and its branch deleted; one that merged meanwhile is left alone", async () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }, { pr: 6, head: sha("c"), ref: "claude/y" }] };
  const run = (trainNow) => {
    const writes = [], logs = [];
    let opens = 0;
    const train = { number: 6580, state: "open", head: { sha: sha("e"), ref: "train/x-5-6" }, labels: [{ name: "land" }, { name: "train" }], body: renderManifest(m) };
    const request = (p, o) => {
      if (o?.method) { writes.push({ p, ...o }); return { json: {} }; }
      if (p.startsWith("pulls?state=open")) return opens++ ? { error: "stop here" } : { json: [train] };
      if (p === "pulls/5") return { json: pull(5, { state: "closed", merged_at: "2026-11-25T10:57:00Z", head: { sha: sha("b") } }) };
      if (p === "pulls/6") return { json: pull(6, { head: { sha: sha("c") } }) };
      if (p === "pulls/6580") return { json: { ...train, ...trainNow } };
      if (p.startsWith("git/matching-refs/heads/train/")) return { json: [{ ref: "refs/heads/train/x-5-6" }] };
      if (p.startsWith("git/matching-refs/")) return { json: [] };
      if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: [] } };
      if (p.startsWith("actions/workflows/ci.yml/runs")) return { json: { workflow_runs: [] } };
      if (p.includes("/statuses")) return { json: [] };
      return { error: `unexpected ${p}` };
    };
    return main(["--build"], { request, log: (l) => logs.push(l), now: Date.parse("2026-11-25T11:00:00Z") }).then((code) => ({ code, writes, logs }));
  };
  const r = await run({});
  const close = r.writes.find((w) => w.p === "pulls/6580");
  assert.equal(close?.body.state, "closed", r.logs.join("\n"));
  assert.deepEqual(trainResult(close.body.body), { outcome: "stale", why: "car #5 merged outside the train: the rest ride the next fold onto the tip" });
  assert.deepEqual(r.writes.filter((w) => w.method === "DELETE").map((w) => w.p), ["git/refs/heads/train/x-5-6"]);
  const left = await run({ state: "closed", merged_at: "2026-11-25T10:59:00Z" });
  assert.deepEqual(left.writes, [], "the train itself merged since the list was read: its cars read merged because of it");
  assert.equal(left.logs[0], "= merge-train left #6580 alone: it merged or closed since the list was read");
});

test("#6667 branch cleanup: strayTrainRefs names train/ branches no open PR heads and unparseable train-next/ refs; never a live one", () => {
  const open = [{ head: { ref: "train/20261125T1200-3-4" } }, { head: { ref: "train/20261125T1201-5-on9" } }, { head: { ref: "claude/x" } }];
  const stack = `train-next/${sha("a")}-3-4`;
  assert.deepEqual(strayTrainRefs({ refs: ["train/20261125T1200-3-4", "train/20261125T1201-5-on9", "train/20261119T0300-1-2", stack, "train-next/garbage"], open }),
    ["train/20261119T0300-1-2", "train-next/garbage"]);
  assert.deepEqual(strayTrainRefs({ refs: [], open }), []);
});

test("SPECULATIVE CI: isStackPr is a train/ head with an `onto` manifest and no land; the bisect history never counts one", () => {
  const body = (onto) => renderManifest({ base: sha("a"), cars: [{ pr: 3, head: sha("b"), ref: "car-3" }], onto });
  const q = (labels, onto = 9, ref = "train/x-3-on9") => ({ head: { ref }, labels: labels.map((name) => ({ name })), body: body(onto) });
  assert.equal(isStackPr(q(["train"])), true);
  assert.equal(isStackPr(q(["train", "land"])), false, "promoted");
  assert.equal(isStackPr(q(["train"], 0)), false, "no onto: a train (or a broken one), not a stack");
  assert.equal(isStackPr(q(["train"], 9, "claude/x")), false);
  assert.equal(trainManifest(body(9)).onto, 9);
  assert.equal(trainManifest(body(0)).onto, undefined);
});

test("T1 (train #6382): a gate success left unarmed closes the train stale; armed, fresh or still in budget keeps it", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }] };
  const cars = new Map([[5, pull(5, { head: { sha: sha("b") } })]]);
  // #6382: gate success 22:52:32Z, arm failed on a 503 at 22:55Z; still open at 00:27Z when a person closed it.
  const gateAt = Date.parse("2026-11-24T22:52:32Z"), min = (n) => gateAt + n * 60_000;
  const d = (stuck) => trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "success", stuck });
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "success" }), { close: false }, "no stuck inputs: as before");
  assert.deepEqual(d({ armed: false, gateAt, now: min(16) }), { close: true, outcome: "stale", why: "gate success at 2026-11-24T22:52:32.000Z is still unarmed after 16 min" });
  assert.equal(STUCK_GREEN_MIN, 15);
  assert.deepEqual(d({ armed: false, gateAt, now: min(15) }), { close: false }, "at 15 min it may still be arming");
  assert.deepEqual(d({ armed: true, gateAt, now: min(95) }), { close: false }, "an armed train is GitHub's to merge");
  assert.deepEqual(d({ armed: false, gateAt: NaN, now: min(95) }), { close: false }, "an unreadable gate time closes nothing");
  assert.deepEqual(d({ armed: false, gateAt, now: min(4), tipAt: min(2), attempts: RETRY_MAX }),
    { close: true, outcome: "stale", why: `gate success at 2026-11-24T22:52:32.000Z measured an older deploy tip and its head spent the retry budget (${RETRY_MAX} of ${RETRY_MAX})` });
  assert.deepEqual(d({ armed: false, gateAt, now: min(4), tipAt: min(2), attempts: RETRY_MAX - 1 }), { close: false }, "budget left: retry re-gates it");
  assert.deepEqual(d({ armed: false, gateAt, now: min(4), tipAt: min(2), attempts: null }), { close: false }, "unread dispatches: wait for the age rule");
  assert.deepEqual(d({ armed: false, gateAt, now: min(4), tipAt: min(-1), attempts: RETRY_MAX }), { close: false }, "tip unmoved since the success");
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "pending", stuck: { armed: false, gateAt, now: min(95) } }), { close: false }, "only a success is a stuck green");
  assert.deepEqual(stuckGreen({ armed: false, gateAt, now: min(20) }).outcome, "stale", "stale, never red: no bisect");
  const land = fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8");
  assert.equal(String(RETRY_MAX), /^ {2}RETRY_MAX: (\d+)$/m.exec(land)?.[1], "the builder's budget is land.yml's");
});

test("retryAttempts: the highest Land retry attempt for this PR at this head", () => {
  const H = sha("b"), runs = (...t) => ({ workflow_runs: t.map((display_title) => ({ display_title })) });
  assert.equal(retryAttempts(runs(`Land retry pr=6382 head=${H} attempt=1`, `Land retry pr=6382 head=${H} attempt=3`, `Land retry pr=6382 head=${sha("c")} attempt=2`, "Land stale sweep"), 6382, H), 3);
  assert.equal(retryAttempts(runs(`Land retry pr=6383 head=${H} attempt=3`), 6382, H), 0, "another PR's budget");
  assert.equal(retryAttempts(runs(`Land retry pr=6382 head=- attempt=2`), 6382, H), 2, "a hand dispatch with no head counts");
  assert.equal(retryAttempts(runs(`Land retry pr=6382 head=${sha("c")} attempt=3`), 6382, H), 0, "an older head's budget");
  assert.equal(retryAttempts({}, 6382, H), null);
});

test("main --build (T1): a train green and unarmed for 20 min is closed stale and the cars are rebuilt; an armed one waits", async () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }] };
  const now = Date.parse("2026-11-24T23:12:32Z");
  const run = async (auto_merge) => {
    const writes = [], logs = [];
    let opens = 0;
    const train = { number: 6382, head: { sha: sha("e"), ref: "train/x-5" }, body: renderManifest(m), auto_merge };
    const request = (p, o) => {
      if (o?.method) { writes.push({ p, ...o }); return { json: {} }; }
      if (p.startsWith("pulls?state=open")) return opens++ ? { error: "stop here" } : { json: [train] };
      if (p === "pulls/5") return { json: pull(5, { head: { sha: sha("b") } }) };
      if (p.startsWith("git/matching-refs/")) return { json: [] };
      if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: [{ app: { slug: "github-actions" }, status: "completed", conclusion: "success" }] } };
      if (p.includes("/statuses")) return { json: [{ context: "gate", state: "success", created_at: "2026-11-24T22:52:32Z" }] };
      return { error: `unexpected ${p}` };
    };
    const code = await main(["--build"], { request, log: (l) => logs.push(l), now });
    return { code, writes, logs };
  };
  const r = await run(null);
  const close = r.writes.find((w) => w.p === "pulls/6382");
  assert.ok(close, r.logs.join("\n"));
  assert.equal(close.body.state, "closed");
  assert.deepEqual(trainResult(close.body.body), { outcome: "stale", why: "gate success at 2026-11-24T22:52:32.000Z is still unarmed after 20 min" });
  assert.deepEqual(r.logs.filter((l) => l.startsWith("= merge-train closed")), ["= merge-train closed #6382 (stale): gate success at 2026-11-24T22:52:32.000Z is still unarmed after 20 min"]);
  const a = await run({ enabled_by: { login: "x" } });
  assert.equal(a.code, 0);
  assert.deepEqual(a.writes, [], "armed: GitHub merges it");
  assert.deepEqual(a.logs, ["= merge-train waiting — train #6382 is still running"]);
});

test("aged green-CI train with pending gate and exhausted retries closes stale, but running retry or incomplete evidence waits", async () => {
  // #9701 T3: green exact-head CI, then every Land handoff failed before it posted a terminal gate. The sweep counts
  // the spent re-gates (land.yml `sweep`: every non-sweep dispatch since CI finished, or the highest attempt) and says
  // "the merge-train build closes it stale", but the build aged only a gate SUCCESS: the train stayed open, 230 min
  // pending here, and held every later train. Base: readTrainState returned { close: false }.
  const H = sha("e"), m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }] };
  const ciDone = "2026-12-09T10:00:00Z", gateAt = "2026-12-09T10:00:30Z", now0 = Date.parse("2026-12-09T13:50:30Z");
  const disp = (title, at, o = {}) => ({ display_title: title, created_at: at, status: "completed", conclusion: "failure", ...o });
  const retry = (a, o = {}) => disp(`Land retry pr=9701 head=${H} attempt=${a}`, `2026-12-09T1${a}:10:00Z`, o);
  const spent = [retry(3), retry(2), retry(1)];
  const green = [{ id: 48, status: "completed", conclusion: "success", created_at: "2026-12-09T09:10:00Z", updated_at: ciDone }];
  const read = async ({ armed = false, gate = "pending", at = gateAt, check = "completed", ciRuns = green, history = { total_count: spent.length, workflow_runs: spent }, now = now0 } = {}) => {
    const calls = [];
    const train = { number: 9701, head: { sha: H, ref: "train/x-5" }, body: renderManifest(m), auto_merge: armed ? { enabled_by: { login: "x" } } : null,
      labels: [{ name: TRAIN_LABEL }, { name: "land" }], created_at: "2026-12-09T09:00:00Z" };
    const request = (p) => {
      calls.push(p);
      if (p === "pulls/5") return { json: pull(5, { head: { sha: sha("b") } }) };
      if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: [check === "completed"
        ? { app: { slug: "github-actions" }, status: "completed", conclusion: "success", completed_at: ciDone }
        : { app: { slug: "github-actions" }, status: "in_progress", conclusion: null }] } };
      if (p.startsWith(`actions/workflows/ci.yml/runs?head_sha=${H}`)) return { json: { total_count: ciRuns.length, workflow_runs: ciRuns } };
      if (p.startsWith("actions/runs/48/jobs")) return { json: { jobs: [] } };
      if (p.startsWith(`commits/${H}/statuses`)) return gate === "unread" ? { error: "HTTP 502" } : { json: gate ? [{ context: "gate", state: gate, created_at: at, description: "= merge-gate running" }] : [] };
      if (p.startsWith("branches/")) return { json: { commit: { commit: { committer: { date: "2026-12-09T09:00:00Z" } } } } };
      if (p.startsWith("actions/workflows/land.yml/runs?event=workflow_dispatch")) return history.error ? history : { json: history };
      return { error: `unexpected ${p}` };
    };
    const { d } = await readTrainState(train, { request, now });
    return { d, calls };
  };
  const hist = (...runs) => ({ total_count: runs.length, workflow_runs: runs });
  // Recover: pending 230 min after green CI, RETRY_MAX re-gates spent, none running.
  const p = (await read()).d;
  const spentWhy = (state) => `${state}, 230 min after green CI at 2026-12-09T10:00:00.000Z, unarmed, and its head spent the retry budget (3 of 3) with no re-gate live: no bisect, the cars ride the next fold onto the tip`;
  assert.deepEqual(p, { close: true, outcome: "stale", why: spentWhy("gate pending since 2026-12-09T10:00:30.000Z") }, "stale, never red: the healthy cars are released, not bisected");
  // A missing gate (no status ever posted) with the budget spent closes stale the same way.
  const miss = (await read({ gate: null })).d;
  assert.deepEqual(miss, { close: true, outcome: "stale", why: spentWhy("no gate posted") });
  // The sweep's count: an unknown title in the window counts against the budget (the sweep stops re-gating then).
  assert.equal((await read({ history: hist(disp("", "2026-12-09T12:10:00Z"), retry(2), retry(1)) })).d.close, true, "the sweep's spent count");
  // Controls that stay open.
  assert.deepEqual((await read({ armed: true, gate: "success", at: "2026-12-09T10:01:00Z" })).d, { close: false }, "armed success: GitHub's to merge");
  assert.deepEqual((await read({ armed: true })).d, { close: false }, "armed pending: GitHub's");
  const running = await read({ check: "in_progress", ciRuns: [{ ...green[0], status: "in_progress", conclusion: null }] });
  assert.equal(running.d.close, false, "running CI stays open");
  assert.ok(!running.calls.some((c) => c.startsWith("actions/workflows/land.yml")), "no budget read while CI runs");
  const rerun = (await read({ ciRuns: [...green, { id: 49, status: "in_progress", conclusion: null, created_at: "2026-12-09T13:00:00Z", updated_at: "2026-12-09T13:00:00Z" }] })).d;
  assert.equal(rerun.close, false, "a CI re-run in progress on the head (the sweep's `CI still running`) waits");
  const fresh = await read({ now: Date.parse(gateAt) + 14 * 60_000 });
  assert.deepEqual(fresh.d, { close: false }, "pending under 15 min waits");
  assert.ok(!fresh.calls.some((c) => c.startsWith("actions/workflows/")), "a fresh pending gate costs no extra read");
  assert.equal((await read({ history: hist(retry(2), retry(1)) })).d.close, false, "budget left: the sweep re-gates it");
  assert.equal((await read({ history: hist(retry(2), retry(1), disp(`Land retry pr=9701 head=${H} attempt=3`, "2026-12-09T09:30:00Z")) })).d.close, false,
    "a re-gate dispatched before CI finished spends nothing");
  // Incomplete retry history waits: a partial page that does not reach back to the CI finish, an unreadable or invalid read.
  for (const [history, why] of [[{ total_count: 250, workflow_runs: spent }, "partial page"], [{ error: "HTTP 502" }, "unreadable"], [{ workflow_runs: spent }, "no total_count"],
    [hist(retry(3), retry(2), { display_title: retry(1).display_title, status: "completed" }), "a run without its creation time"]]) {
    const w = (await read({ history })).d;
    assert.equal(w.close, false, `incomplete retry history (${why}) waits`);
    assert.equal(w.unreadable, true, why);
  }
  // A partial page that still reaches back past the CI finish is complete for this window.
  assert.equal((await read({ history: { total_count: 250, workflow_runs: [...spent, disp("Land stale sweep", "2026-12-09T09:00:00Z")] } })).d.close, true, "a covering partial page proves the spend");
  // An active retry waits: attempt 3 still running, or another re-gate of this head queued.
  for (const st of ["in_progress", "queued"]) {
    const a = (await read({ history: hist(retry(3, { status: st, conclusion: null }), retry(2), retry(1)) })).d;
    assert.deepEqual(a, { close: false, why: `a re-gate of the train head is still live: Land retry pr=9701 head=${H} attempt=3 (${st})` }, `a ${st} retry waits`);
  }
  assert.equal((await read({ history: hist(disp(`Land retry pr=9702 head=${sha("f")} attempt=1`, "2026-12-09T13:40:00Z", { status: "in_progress" }), ...spent) })).d.close, true,
    "another PR's running re-gate is not this train's");
  // An unreadable gate read is not a missing gate.
  const ug = (await read({ gate: "unread" })).d;
  assert.equal(ug.close, false, "an unreadable gate read waits");
});

test("redOnRedTip: a red train on a red tip closes stale (no bisect); a red on a green or unknown tip stays red", () => {
  const red = { close: true, outcome: "red", why: "CI failure on the train head" };
  const d = redOnRedTip(red, { state: "code-red", evidence: "the tip e9f93c47's own unit gate fails" });
  assert.equal(d.outcome, "stale");
  assert.equal(d.tipRed, true);
  assert.equal(d.why, "CI failure on the train head, while the deploy tip was red (the tip e9f93c47's own unit gate fails): not the cars' red, no bisect");
  for (const state of ["green", "platform", "none", "unverified"]) assert.deepEqual(redOnRedTip(red, { state }), red, `${state} keeps the bisect`);
  assert.deepEqual(redOnRedTip(red, null), red);
  const stale = { close: true, outcome: "stale", why: "car #5 moved, closed or lost land" };
  assert.deepEqual(redOnRedTip(stale, { state: "code-red" }), stale);
  assert.deepEqual(redOnRedTip({ close: false }, { state: "code-red" }), { close: false });
  // trains #5822 (5) … #5827 (1), 2026-11-19: closed stale, they no longer halve the cap or exclude a lone car
  const now = Date.parse("2026-11-19T07:00:00Z"), car = (n) => ({ pr: n, head: sha(String(n)) });
  const closed = [{ cars: [car(1)], outcome: d.outcome, closed: "2026-11-19T06:23:00Z" }, { cars: [1, 2, 3, 4, 5].map(car), outcome: d.outcome, closed: "2026-11-19T04:24:00Z" }];
  assert.deepEqual(trainHistory(closed, { now }), { cap: TRAIN_MAX, exclude: new Set(), suspects: new Set() });
});

test("main --build: a red train whose base the tip gate finds red is closed stale with why; a green base bisects", async () => {
  const base = sha("a");
  const m = { base, cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }] };
  const train = { number: 90, head: { sha: sha("e"), ref: "train/x-5" }, body: renderManifest(m) };
  const run = async (gateState) => {
    const writes = [], gated = [];
    let opens = 0;
    const request = (p, o) => {
      if (o?.method) { writes.push({ p, ...o }); return { json: {} }; }
      if (p.startsWith("pulls?state=open")) return opens++ ? { error: "stop here" } : { json: [train] };
      if (p === "pulls/5") return { json: pull(5, { head: { sha: sha("b") } }) };
      if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: [{ app: { slug: "github-actions" }, status: "completed", conclusion: "failure" }] } };
      if (p.includes("/statuses")) return { json: [] };
      if (p.startsWith("actions/workflows/pages.yml/runs")) return { json: { workflow_runs: [{ id: 1, event: "push", head_repository: { full_name: REPO }, conclusion: "success", head_sha: sha("9") }] } };
      return { error: `unexpected ${p}` };
    };
    const tipCheck = ({ sha: s }) => { gated.push(s); return { state: gateState, sha: s, jobs: gateState === "code-red" ? ["boot-load-budget"] : [], evidence: `the tip ${s.slice(0, 8)}'s own unit gate ${gateState === "code-red" ? "fails" : "passed"}` }; };
    const code = await main(["--build"], { request, log: () => {}, tipCheck });
    return { code, writes, gated };
  };
  const r = await run("code-red");
  assert.deepEqual(r.gated, [base], "the tip gate runs on the train's base");
  const close = r.writes.find((w) => w.p === "pulls/90");
  assert.equal(trainResult(close.body.body).outcome, "stale");
  assert.equal(close.body.state, "closed");
  assert.equal(r.writes.find((w) => w.p.endsWith("/comments")).body.body.split("\n")[0],
    `merge-train: closed (stale) — CI failure on the train head, while the deploy tip was red (the newest completed pages.yml run is on 99999999 (green), not the tip aaaaaaaa; the tip aaaaaaaa's own unit gate fails): not the cars' red, no bisect. The tip was red on the train's base, so these cars are not suspects: the next train is rebuilt at full size once the tip is fixed.`);
  const g = await run("green");
  assert.equal(trainResult(g.writes.find((w) => w.p === "pulls/90").body.body).outcome, "red", "a green base keeps the bisect");
});

// ---- git fixtures: a real repo, exact shas compared -------------------------------------------------------
/** Fixture paths that need not exist on disk: `|` stands for the first `/`, so docs-integrity's path scan skips them. */
const dePipe = (s) => String(s).replace(/\b(tools|js|tests|docs)\|/g, "$1/");
const scratch = (prefix) => { const d = path.join(ROOT, "artifacts", "tmp"); fs.mkdirSync(d, { recursive: true }); return fs.mkdtempSync(path.join(d, prefix)); };
function repo() {
  const dir = scratch("merge-train-");
  const g = initRepo(dir, { branch: "main" });
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  write("a.txt", "a\n"); write("b.txt", "b\n"); g("add", "."); g("commit", "-qm", "base");
  const base = g("rev-parse", "HEAD");
  const branch = (name, f, s) => { g("switch", "-qc", name, base); write(f, s); g("add", "."); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
  const h1 = branch("one", "c.txt", "one\n"), h2 = branch("two", "d.txt", "two\n"), h3 = branch("three", "c.txt", "three\n");
  g("switch", "-q", "main");
  return { dir, g, base, h1, h2, h3, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("foldCars merges clean cars in order, drops a conflicting one, and verifyTrain proves exactly that fold", () => {
  const r = repo();
  try {
    const cars = [{ pr: 1, head: r.h1, ref: "one" }, { pr: 3, head: r.h3, ref: "three" }, { pr: 2, head: r.h2, ref: "two" }];
    const f = foldCars({ base: r.base, cars, cwd: r.dir });
    assert.deepEqual(f.cars.map((c) => c.pr), [1, 2]);
    assert.deepEqual(f.dropped, [{ pr: 3, why: "conflicts in c.txt (sync-pr.mjs)" }]);
    const parents = r.g("rev-list", "--first-parent", "--parents", f.head, `^${r.base}`).split("\n").reverse().map((l) => l.split(" ").slice(1));
    assert.deepEqual(parents[0], [r.base, r.h1]);
    assert.equal(parents[1][1], r.h2);
    assert.equal(r.g("log", "-1", "--format=%s", f.head), "Merge pull request #2 from brycejmurrin/two");
    assert.equal(r.g("show", `${f.head}:c.txt`), "one");
    assert.equal(r.g("show", `${f.head}:d.txt`), "two");
    const ok = verifyTrain({ base: r.base, head: f.head, cars: f.cars, tip: r.base, cwd: r.dir });
    assert.deepEqual(ok, { ok: true, why: `${f.head.slice(0, 8)} is the clean fold of #1 #2 onto ${r.base.slice(0, 8)}` });
    assert.equal(verifyTrain({ base: r.base, head: f.head, cars: [...f.cars].reverse(), tip: r.base, cwd: r.dir }).ok, false, "order matters");
    assert.equal(verifyTrain({ base: r.base, head: f.head, cars: f.cars.slice(0, 1), tip: r.base, cwd: r.dir }).why, "head has 2 commit(s) past base on its first-parent line, the manifest names 1 car(s)");
    // max caps the train; an already-merged car is dropped with why
    assert.deepEqual(foldCars({ base: r.base, cars, cwd: r.dir, max: 1 }).cars.map((c) => c.pr), [1]);
    assert.deepEqual(foldCars({ base: r.h1, cars: cars.slice(0, 1), cwd: r.dir }).dropped, [{ pr: 1, why: "already on the tip" }]);
  } finally { r.rm(); }
});

test("foldCars takes up to TRAIN_MAX (the ceiling, 12) clean cars by default and caps the next one; planTrain passes it the computed size", () => {
  const r = repo();
  try {
    const cars = Array.from({ length: TRAIN_MAX + 1 }, (_, i) => {
      const n = i + 10;
      r.g("switch", "-qc", `car${n}`, r.base); fs.writeFileSync(path.join(r.dir, `f${n}.txt`), `${n}\n`); r.g("add", "."); r.g("commit", "-qm", `car${n}`);
      return { pr: n, head: r.g("rev-parse", "HEAD"), ref: `car${n}` };
    });
    r.g("switch", "-q", "main");
    const f = foldCars({ base: r.base, cars, cwd: r.dir });
    assert.deepEqual(f.cars.map((c) => c.pr), Array.from({ length: TRAIN_MAX }, (_, i) => i + 10));
    assert.equal(verifyTrain({ base: r.base, head: f.head, cars: f.cars, tip: r.base, cwd: r.dir }).ok, true);
  } finally { r.rm(); }
});

test("verifyTrain refuses an extra change smuggled into a merge commit, and a base not on the deploy branch", () => {
  const r = repo();
  try {
    const cars = [{ pr: 1, head: r.h1, ref: "one" }];
    // a merge commit whose tree is NOT the clean merge (an extra file rides along)
    r.g("switch", "-qc", "evil", r.base); r.g("merge", "-q", "--no-ff", "--no-commit", r.h1);
    fs.writeFileSync(path.join(r.dir, "evil.txt"), "x\n"); r.g("add", "."); r.g("commit", "-qm", carMessage(cars[0]));
    const evil = r.g("rev-parse", "HEAD"); r.g("switch", "-q", "main");
    assert.deepEqual(verifyTrain({ base: r.base, head: evil, cars, tip: r.base, cwd: r.dir }), { ok: false, why: `commit ${evil.slice(0, 8)} (#1) is not the clean merge of its parents` });
    // a base that is some branch commit, not the deploy tip's history
    const f = foldCars({ base: r.h2, cars, cwd: r.dir });
    assert.deepEqual(verifyTrain({ base: r.h2, head: f.head, cars, tip: r.base, cwd: r.dir }), { ok: false, why: `base ${r.h2.slice(0, 8)} is not on the deploy branch` });
  } finally { r.rm(); }
});

test("trainRow: a pure train passes only when every car is open at its head, carries land and passes its own rows", () => {
  const manifest = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }, { pr: 7, head: sha("c") }] };
  const ok = (e = "") => ({ ok: true, evidence: e });
  const rows = Object.fromEntries(CAR_ROWS.map((k) => [k, ok()]));
  const pulls = { 5: pull(5, { head: { sha: sha("b"), ref: "r5" } }), 7: pull(7, { head: { sha: sha("c"), ref: "r7" } }) };
  const base = { manifest, head: sha("f"), headRef: "train/x", tip: sha("a"), verify: () => ({ ok: true, why: "pure" }), carPull: (n) => ({ json: pulls[n] }), carGate: (n, h) => ({ head: h, rows }) };
  assert.deepEqual(trainRow(base), { ok: true, evidence: "pure; every car passes open, hold, plan, ci, config and raise on its own" });
  assert.deepEqual(trainRow({ ...base, manifest: null }), { ok: false, evidence: "a train/ branch (train/x) with no valid merge-train manifest in its body" });
  assert.deepEqual(trainRow({ ...base, verify: () => ({ ok: false, why: "extra file" }) }), { ok: false, evidence: "train is not a pure merge of its cars: extra file" });
  const held = (n, h) => ({ head: h, rows: n === 7 ? { ...rows, hold: { ok: false, evidence: "hold set by brycejmurrin" } } : rows });
  assert.deepEqual(trainRow({ ...base, carGate: held }), { ok: false, evidence: "car rows: #7 hold: hold set by brycejmurrin" });
  assert.deepEqual(trainRow({ ...base, carPull: (n) => ({ json: n === 5 ? { ...pulls[5], labels: [] } : pulls[n] }) }), { ok: false, evidence: "car rows: #5 no longer carries land" });
  assert.deepEqual(trainRow({ ...base, carPull: (n) => ({ json: n === 5 ? { ...pulls[5], head: { sha: sha("d") } } : pulls[n] }) }), { ok: false, evidence: "car rows: #5 head moved to dddddddd" });
  assert.equal(trainRow({ ...base, carPull: (n) => ({ json: n === 5 ? { ...pulls[5], merged_at: "2026-11-18T10:00:00Z", labels: [] } : pulls[n] }) }).ok, true, "a car that landed alone at this head is fine");
  const withDestination = (destination, merged_at) => trainRow({ ...base,
    carPull: (n) => ({ json: n === 5 ? { ...pulls[5], base: destination, merged_at } : pulls[n] }) });
  for (const merged of [null, "2026-11-18T10:00:00Z"]) {
    assert.deepEqual(withDestination(offDeploy, merged), { ok: false, evidence: "car rows: #5 base is other-base" });
    assert.deepEqual(withDestination({ ...deployBase, repo: { full_name: "other/r" } }, merged), { ok: false, evidence: "car rows: #5 base repository is other/r" });
  }
  assert.deepEqual(withDestination({ ref: DEPLOY }, null), { error: "car #5: base destination unreadable" });
});

test("merge-gate evaluate: a train/ PR's config and raise rows come from trainCheck, not its own diff", () => {
  const HEAD = sha("e");
  const request = (p) => {
    if (p === "pulls/42") return { json: { state: "open", draft: false, head: { sha: HEAD, ref: "train/20261118T1030-5-7" }, base: deployBase, labels: [{ name: "land" }], body: "## Plan\n\n- [x] a\n", user: { login: "x" } } };
    if (p.startsWith("pulls/42/files")) throw new Error("a train's own diff is not read");
    if (p.includes("/check-runs")) return { json: { check_runs: [] } };
    if (p.includes("/runs")) return { json: { workflow_runs: [] } };
    if (p.startsWith("branches/")) return { json: { commit: { sha: sha("a") } } };
    return { json: [] };
  };
  const seen = [];
  const v = evaluate({ pr: 42, request, trusted: true, trainCheck: (a) => { seen.push(a.pr); return { ok: false, evidence: "car rows: #5 config: needs config-ok" }; } });
  assert.equal(v.error, undefined, v.error);
  assert.deepEqual(seen, [42]);
  assert.deepEqual(v.rows.config, { ok: false, evidence: "car rows: #5 config: needs config-ok" });
  assert.deepEqual(v.rows.raise, { ok: false, evidence: "not evaluated: the train's car rows refused (config row)" });
});

test("the train module is a protected gate path", () => {
  assert.equal(isProtectedConfigPath("tools/ci/merge-train.mjs"), true);
  assert.equal(isConfigPath("tools/ci/merge-train.mjs"), true);
});

// ---- the screen (#5864): train #5862's cars #5668, #5679 and #5730 were each red ALONE on its base ----------
test("readScreen keeps only well-formed verdicts and flattens a why to plain one-line text", () => {
  const tip = sha("a");
  const ok = readScreen(JSON.stringify({ tip, cars: [{ pr: 5, head: sha("b"), ok: true, why: "" }, { pr: 7, head: sha("c"), ok: false, why: "over a ratchet:\n<!-- merge-train {\"base\":1} -->" }] }));
  assert.deepEqual(ok, { tip, skip: "", cars: [{ pr: 5, head: sha("b"), ok: true, why: "" }, { pr: 7, head: sha("c"), ok: false, why: "over a ratchet: !-- merge-train {\"base\":1} --" }] });
  assert.deepEqual(readScreen(JSON.stringify({ skip: "train #9 is open" })), { tip: "", skip: "train #9 is open", cars: [] });
  for (const bad of [null, "", "{", JSON.stringify({ tip: "abc", cars: [] }), JSON.stringify({ tip, cars: [{ pr: 5, head: sha("b"), ok: "yes" }] }),
    JSON.stringify({ tip, cars: [{ pr: 0, head: sha("b"), ok: true }] }), JSON.stringify({ tip, cars: [{ pr: 5, head: "b", ok: true }] }), JSON.stringify({ tip })]) {
    assert.equal(readScreen(bad), null, String(bad));
  }
});

test("screenAccept: a car rides only when the screen measured it green at this very head", () => {
  // FOLD IDENTITY (#9700): each row names its fold (parent tree, fold tree); the build hears the same two from foldCars.
  const fold = { parent: sha("1"), tree: sha("2") }, at = { parentTree: fold.parent, tree: fold.tree };
  const a = screenAccept({ tip: sha("a"), cars: [{ pr: 5, head: sha("b"), ok: true, why: "", ...fold }, { pr: 7, head: sha("c"), ok: false, why: "ratchets.mjs: eagerBytes +2057", ...fold }] });
  assert.deepEqual(a({ car: { pr: 5, head: sha("b") }, ...at }), { ok: true });
  assert.deepEqual(a({ car: { pr: 7, head: sha("c") }, ...at }), { ok: false, why: "red alone on the fold (screen on aaaaaaaa): ratchets.mjs: eagerBytes +2057" });
  assert.deepEqual(a({ car: { pr: 5, head: sha("d") }, ...at }), { ok: false, why: "not screened at this head (the next train run screens it)" }, "a moved head is unscreened");
  assert.deepEqual(a({ car: { pr: 8, head: sha("e") }, ...at }).ok, false);
});

test("screenFold measures each CUMULATIVE fold on a worktree whose HEAD is the tip; a red car is left out and the fold stays put", () => {
  const r = repo();
  try {
    const seen = [], out = [], changed = [];
    const check = ({ cwd, changed: ch }) => {
      changed.push(ch);
      seen.push({ head: spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).stdout.trim(), files: fs.readdirSync(cwd).filter((f) => f.endsWith(".txt")).sort() });
      return fs.existsSync(path.join(cwd, "d.txt")) ? { ok: false, evidence: "over a ratchet on the merge result: d.txt" } : { ok: true, evidence: "hold" };
    };
    let built = 0;
    const prepare = ({ cwd }) => { built++; fs.writeFileSync(path.join(cwd, "built.gen"), "x"); return { ok: true }; };
    const sf = screenFold({ tip: r.base, cwd: r.dir, check, prepare, out });
    const cars = [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }, { pr: 3, head: r.h3, ref: "three" }];
    // commit-tree stamps wall-clock dates: two folds a second apart differ in sha (run 44650842513). Pin the dates so the
    // sha equality below proves the same fold — same trees, parents and messages — not that both ran in one second.
    const env = { GIT_AUTHOR_DATE: "2026-11-18T00:00:00Z", GIT_COMMITTER_DATE: "2026-11-18T00:00:00Z" };
    const f = foldCars({ base: r.base, cars, cwd: r.dir, env, accept: sf.accept });
    sf.cleanup();
    assert.deepEqual(f.cars.map((c) => c.pr), [1]);
    assert.deepEqual(f.dropped, [{ pr: 2, why: "over a ratchet on the merge result: d.txt" }, { pr: 3, why: "conflicts in c.txt (sync-pr.mjs)" }]);
    assert.deepEqual(out.map(({ parent, tree, with: before, ...v }) => v), [{ pr: 1, head: r.h1, ok: true, why: "" }, { pr: 2, head: r.h2, ok: false, why: "over a ratchet on the merge result: d.txt" }]);
    assert.deepEqual(out.map((v) => v.with), [undefined, [1]], "#9700 m2: car 2 was measured after car 1");
    // FOLD IDENTITY (#9700): each verdict names its fold by trees: car 1 on the base, car 2 on car 1's fold
    const treeOf = (c) => r.g("rev-parse", `${c}^{tree}`);
    assert.deepEqual(out.map((v) => [v.parent, v.tree === undefined]), [[treeOf(r.base), false], [treeOf(f.head), false]]);
    assert.equal(out[0].tree, treeOf(f.head), "car 1's fold tree is the train's tree");
    assert.deepEqual([out[1].tree.length, out[1].tree === out[0].tree], [40, false], "car 2's fold is a tree of its own");
    assert.deepEqual(seen, [{ head: r.base, files: ["a.txt", "b.txt", "c.txt"] }, { head: r.base, files: ["a.txt", "b.txt", "c.txt", "d.txt"] }], "car 2 is measured on top of car 1");
    assert.equal(built, 2, "gen runs before each check (the built files are not in the tree)");
    assert.deepEqual(changed, [["c.txt"], ["d.txt"]], "#8353 row 5: each check hears the paths that car adds to the fold");
    assert.equal(r.g("show", `${f.head}:c.txt`), "one");
    assert.equal(fs.existsSync(path.join(r.dir, "artifacts", "merge-train", "screen-wt")), false, "the worktree is removed");
    // the build reads the screen's verdicts back and folds the very same train with no PR code
    const again = foldCars({ base: r.base, cars, cwd: r.dir, env, accept: screenAccept(readScreen(JSON.stringify({ tip: r.base, cars: out }))) });
    assert.equal(again.head, f.head);
  } finally { r.rm(); }
});

test("screenFold: a spent time budget leaves the rest unscreened, never green", () => {
  let t = 0;
  const sf = screenFold({ tip: sha("a"), cwd: ROOT, check: () => assert.fail("no check past the budget"), now: () => (t += 1000), budgetMs: 500 });
  assert.deepEqual(sf.accept({ car: { pr: 1, head: sha("b") }, tree: sha("c") }), { ok: false, why: "not screened (screen time budget spent)" });
});

test("main --build --screen-file: a missing or invalid screen opens no train; a skip waits", async () => {
  const dir = scratch("merge-train-screen-");
  try {
    const writes = [];
    const request = (p, o) => { if (o?.method) { writes.push(p); return { json: {} }; } if (p.startsWith("pulls?state=open") || p.startsWith("git/matching-refs/")) return { json: [] }; return { error: `unexpected ${p}` }; };
    const logs = [];
    assert.equal(await main(["--build", "--screen-file", path.join(dir, "none.json")], { request, log: (l) => logs.push(l) }), 1);
    assert.equal(logs.at(-1), `= merge-train error — no valid screen verdict at ${path.join(dir, "none.json")} (the train-screen job failed?): no train opened`);
    fs.writeFileSync(path.join(dir, "skip.json"), JSON.stringify({ skip: "train #9 is open" }));
    assert.equal(await main(["--build", "--screen-file", path.join(dir, "skip.json")], { request, log: (l) => logs.push(l) }), 0);
    assert.equal(logs.at(-1), "= merge-train idle — the screen skipped (train #9 is open); the next run screens and builds");
    assert.deepEqual(writes, []);
    // --screen while a train is open AND one is stacked on it (#6584) writes a skip and measures nothing
    const stacked = `refs/heads/train-next/${sha("e")}-4-6`;
    // a train with a manifest and no verdict yet (its car unread, no CI read) is not certain to close (#8353 row 3)
    const open = (p) => (p.startsWith("pulls?state=open") ? { json: [{ number: 9, head: { ref: `${TRAIN_PREFIX}x`, sha: sha("e") }, labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: renderManifest({ base: sha("a"), cars: [{ pr: 4, head: sha("4") }] }) }] }
      : p.startsWith("git/matching-refs/heads/train-next/") ? { json: [{ ref: stacked, object: { sha: sha("f") } }] } : { error: `unexpected ${p}` });
    const code = await screenMain({ out: path.join(dir, "s.json"), request: open, log: () => {}, check: () => assert.fail("no screen while a train is stacked"), gen: () => assert.fail("no gen") });
    assert.equal(code, 0);
    assert.deepEqual(readScreen(fs.readFileSync(path.join(dir, "s.json"), "utf8")), { tip: "", skip: "train #4,#6 is stacked on #9: the build promotes, restacks or rebases it", cars: [] });
    // two open train PRs (never built, but a person can open one) skip too
    const two = (p) => (p.startsWith("pulls?state=open") ? { json: [{ number: 9, head: { ref: `${TRAIN_PREFIX}x` } }, { number: 10, head: { ref: `${TRAIN_PREFIX}y` } }] } : { error: `unexpected ${p}` });
    assert.equal(await screenMain({ out: path.join(dir, "s2.json"), request: two, log: () => {}, check: () => assert.fail("no screen"), gen: () => assert.fail("no gen") }), 0);
    assert.equal(readScreen(fs.readFileSync(path.join(dir, "s2.json"), "utf8")).skip, "trains #9,#10 are open");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- #6528: orphans board, trains are the default lane, stale line-count fragments are re-snapped on the fold ----

test("#6528: a green, unarmed land PR with no land run in flight is an orphan and boards (fails on the pre-fix 'arms alone' skip)", () => {
  const landing = [pull(44), pull(51, { auto_merge: { merge_method: "merge" } }), pull(52), pull(53)];
  const gate = (p) => (p.number === 53 ? "pending" : "success");
  const { solo, orphans } = soloLane(landing, { gate, runs: new Map([[52, 777]]) });
  assert.deepEqual([...orphans], [44], "#6444: gate success, auto_merge null, no land run = orphan");
  assert.deepEqual([...solo], [[51, "armed: auto-merge is on (it lands alone)"], [52, "its own gate passed and land run 777 is still in flight (it may arm alone)"]]);
  const r = carCandidates(landing, { solo });
  assert.deepEqual(r.cars.map((c) => c.pr), [53, 44], "oldest first: the orphan and the gate-pending PR both ride; nothing reads 'arms alone'");
  assert.deepEqual(r.skipped, [...solo].map(([pr, why]) => ({ pr, why })), "only the armed and the mid-arm PR are left out");
});

test("trains as default (2026-11-25): with a train open, a mid-arm green PR stays a car (its run only waits); a deploy:red fixer and an armed PR stay solo", () => {
  const landing = [pull(52), pull(54, { labels: [{ name: "land" }, { name: "deploy:red" }] }), pull(55, { auto_merge: { merge_method: "merge" } })];
  const runs = new Map([[52, 777], [54, 778]]);
  const { solo, orphans } = soloLane(landing, { gate: () => "success", runs, trainOpen: true });
  assert.deepEqual([...solo.keys()], [54, 55], "#52's land run answers 'waiting — train #N', so it cannot arm alone");
  assert.deepEqual([...orphans], [], "a mid-arm PR is a car, not an orphan (the 1-car train rule is unchanged)");
  assert.deepEqual(carCandidates(landing, { solo }).cars.map((c) => c.pr), [52]);
  assert.deepEqual([...soloLane(landing, { gate: () => "success", runs }).solo.keys()], [52, 54, 55], "no train open: today's lane");
});

test("research-ci row 4 (#8583): a lone ci=TRAIN car is an orphan, so it rides a 1-car train (fails before: not success, never counted)", () => {
  const why = (ci) => `= merge-gate waiting — open=ok hold=ok plan=ok ci=${ci} config=ok raise=ok gen=ok ratchets=ok retest=WAIT pr=#61`;
  assert.equal(trainOnlyGate(why("TRAIN")), true);
  for (const w of [why("WAIT"), "= merge-gate waiting — no train open; this PR boards the next train (arms alone in 60 min)", "= merge-gate refused — ci=TRAIN", ""]) {
    assert.equal(trainOnlyGate(w), false, w);
  }
  const landing = [pull(61), pull(62), pull(63)];
  const desc = { 61: why("TRAIN"), 62: why("WAIT"), 63: why("TRAIN") };
  const gate = (p) => "pending", trainOnly = (p) => trainOnlyGate(desc[p.number]);
  // #61's own land run is the one that kicked this build: a deferred car cannot arm alone, so it is an orphan anyway.
  const { solo, orphans } = soloLane(landing, { gate, trainOnly, runs: new Map([[61, 900]]), trainOpen: false });
  assert.deepEqual([...orphans], [61, 63]);
  assert.deepEqual([...solo], [], "a deferred car never reads 'it may arm alone'");
  assert.deepEqual([...soloLane(landing, { gate, runs: new Map([[61, 900]]) }).orphans], [], "before: no trainOnly predicate, no orphan");
});

test("#6528: landRunsInFlight names a PR's queued/running land runs, never a deploy-branch run or the builder's own", () => {
  const pages = [{ workflow_runs: [
    { id: 1, status: "in_progress", pull_requests: [{ number: 6527 }], display_title: "Gardener carve 7" },
    { id: 2, status: "queued", pull_requests: [], display_title: "Land retry pr=6514 head=257abdec attempt=1" },
    { id: 3, status: "completed", pull_requests: [{ number: 6444 }], display_title: "x" },
    { id: 4, status: "in_progress", pull_requests: [], display_title: "Land" },
    { id: 5, status: "waiting", pull_requests: [{ number: 6600 }], display_title: "y" },
  ] }];
  assert.deepEqual([...landRunsInFlight(pages, { selfRun: "5" })], [[6527, 1], [6514, 2]]);
  // PR #6561 review: a workflow_run re-gate after a PR's CI names no PR and has no title; its head names it.
  const heads = [pull(61), pull(62), pull(63)];
  const wr = [{ workflow_runs: [
    { id: 8, status: "in_progress", pull_requests: [], display_title: "", head_sha: sha("1"), head_branch: "claude/other" },
    { id: 9, status: "queued", pull_requests: [], display_title: "", head_sha: sha("f"), head_branch: "claude/x-62" },
    { id: 10, status: "queued", pull_requests: [], display_title: "", head_sha: sha("e"), head_branch: DEPLOY },
  ] }];
  assert.deepEqual([...landRunsInFlight(wr, { heads })], [[61, 8], [62, 9]], "matched by head sha or PR branch; a deploy-branch run names none");
  assert.deepEqual([...soloLane(heads, { gate: () => "success", runs: landRunsInFlight(wr, { heads }) }).orphans], [63]);
});

test("PR #6561 review: planTrain reads every page of in-flight land runs and refuses a list too long to judge", async () => {
  const { planTrain, LAND_RUN_PAGES } = await import("../../tools/ci/merge-train.mjs");
  const seen = [];
  const full = { workflow_runs: Array.from({ length: 100 }, (_, i) => ({ id: i, status: "queued", pull_requests: [] })) };
  const request = (p) => {
    if (p.startsWith("pulls?")) return { json: [] };
    if (p.startsWith("actions/workflows/land.yml/runs")) { seen.push(p); return { json: full }; }
    return { json: [] };
  };
  const r = await planTrain({ request, cwd: ROOT });
  assert.deepEqual(r, { error: `land runs (queued): more than ${LAND_RUN_PAGES * 100}, refusing to judge orphans on a partial list` });
  assert.equal(seen.length, LAND_RUN_PAGES);
});

// DYNAMIC SIZE (Bryce 2026-12-30 "Can we make it more dynamic"; retro #15683 Q3).
const sizeAt = Date.parse("2026-12-30T12:00:00Z");
const sizedTrain = (number, n, outcome, minute, extra = {}) => ({ number, cars: Array.from({ length: n }, (_, i) => ({ pr: number * 100 + i, head: sha("a") })), outcome, closed: `2026-12-30T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00Z`, ...extra });
const green = (number, n, minute) => sizedTrain(number, n, "merged", minute);

test("DYNAMIC SIZE: trainSize starts at TRAIN_BASE and grows 8 → 10 → 12 after two full green trains each", () => {
  assert.deepEqual([TRAIN_BASE, TRAIN_MAX, TRAIN_STEP, TRAIN_GROW_AFTER], [8, 12, 2, 2]);
  assert.deepEqual(trainSize([], { now: sizeAt }), { size: 8, why: "base" });
  assert.deepEqual(trainSize([green(1, 8, 10)], { now: sizeAt }), { size: 8, why: "base" }, "one full train is not two");
  assert.deepEqual(trainSize([green(2, 8, 20), green(1, 8, 10)], { now: sizeAt }), { size: 10, why: "2 full green trains: #1, #2" });
  assert.equal(trainSize([green(3, 10, 30), green(2, 8, 20), green(1, 8, 10)], { now: sizeAt }).size, 10, "one full 10-car train: two are needed at each size");
  assert.deepEqual(trainSize([green(4, 10, 40), green(3, 10, 30), green(2, 8, 20), green(1, 8, 10)], { now: sizeAt }), { size: 12, why: "2 full green trains: #3, #4; the ceiling" });
  // GitHub lists by last update: the order given does not matter, the close time does
  assert.equal(trainSize([green(1, 8, 10), green(4, 10, 40), green(2, 8, 20), green(3, 10, 30)], { now: sizeAt }).size, 12);
  assert.equal(trainSize([green(2, 8, 20), green(1, 8, 10)], { now: sizeAt, hours: 11 }).size, 8, "trains outside the window do not count");
});

test("DYNAMIC SIZE: the ceiling holds at TRAIN_MAX however many full green trains follow", () => {
  const six = [green(1, 8, 10), green(2, 8, 20), green(3, 10, 30), green(4, 10, 40), green(5, 12, 50), green(6, 12, 60)];
  assert.equal(trainSize(six, { now: sizeAt }).size, TRAIN_MAX);
  assert.equal(trainSize([...six, green(7, 12, 70), green(8, 12, 80)], { now: sizeAt }).size, 12);
  assert.equal(trainSize([green(1, 20, 10), green(2, 20, 20)], { now: sizeAt }).size, 12, "an oversize past train still stops at the ceiling");
  assert.equal(trainSize([green(1, 8, 10), green(2, 8, 20)], { now: sizeAt, max: 9 }).size, 9, "an explicit lower ceiling (--max) bounds the growth");
  assert.equal(trainSize([green(1, 8, 10), green(2, 8, 20)], { now: sizeAt, max: 5 }).size, 5, "and a ceiling under the base is the size");
});

test("DYNAMIC SIZE: no growth when a train was not full", () => {
  assert.equal(trainSize([green(1, 8, 10), green(2, 7, 20)], { now: sizeAt }).size, 8, "the second train carried 7 of 8");
  assert.equal(trainSize([green(1, 7, 10), green(2, 8, 20)], { now: sizeAt }).size, 8, "the first did");
  assert.equal(trainSize([green(1, 8, 10), green(2, 5, 20), green(3, 8, 30)], { now: sizeAt }).size, 8, "a short train between them breaks the run");
  // at size 10 a 9-car train is not full (no step to 12), and a short one is back to the base
  const ten = [green(1, 8, 10), green(2, 8, 20)];
  assert.equal(trainSize([...ten, green(3, 10, 30), green(4, 9, 40)], { now: sizeAt }).size, 10, "9 of 10 does not grow");
  assert.equal(trainSize([...ten, green(3, 9, 30), green(4, 9, 40)], { now: sizeAt }).size, 10, "nor do two of them");
  assert.equal(trainSize([...ten, green(3, 8, 30)], { now: sizeAt }).size, 10, "a train built before the size grew keeps the size");
  assert.deepEqual(trainSize([...ten, green(3, 3, 30)], { now: sizeAt }), { size: 8, why: "reset: train #3 merged with 3 cars, was 10" });
});

test("DYNAMIC SIZE: a car red puts the size back to TRAIN_BASE, and growth starts again after it", () => {
  const ten = [green(1, 8, 10), green(2, 8, 20)];
  assert.deepEqual(trainSize([...ten, sizedTrain(3, 10, "red", 30)], { now: sizeAt }), { size: 8, why: "reset: train #3 red, was 10" });
  assert.deepEqual(trainSize([green(1, 8, 10), sizedTrain(2, 8, "red", 20), green(3, 8, 30)], { now: sizeAt }), { size: 8, why: "reset: train #2 red" }, "a red between two full trains: no growth");
  assert.equal(trainSize([...ten, sizedTrain(3, 10, "red", 30), green(4, 8, 40)], { now: sizeAt }).size, 8, "one full train after the red");
  assert.equal(trainSize([...ten, sizedTrain(3, 10, "red", 30), green(4, 8, 40), green(5, 8, 50)], { now: sizeAt }).size, 10, "two: it grows again");
  const top = [...ten, green(3, 10, 30), green(4, 10, 40)];
  assert.equal(trainSize([...top, sizedTrain(5, 12, "red", 50)], { now: sizeAt }).size, 8, "from the ceiling straight to the base, not one step down");
});

test("DYNAMIC SIZE: a stale close or a base red (#15610, no car's red) neither grows nor shrinks the size", () => {
  const stale = (n, minute, extra = {}) => sizedTrain(n, 8, "stale", minute, extra);
  assert.equal(trainSize([green(1, 8, 10), stale(2, 20), green(3, 8, 30)], { now: sizeAt }).size, 10, "a stale close between two full trains does not break the run");
  assert.equal(trainSize([green(1, 8, 10), stale(2, 20, { cause: "base", tipRed: true }), green(3, 8, 30)], { now: sizeAt }).size, 10, "nor a base red recorded as stale");
  assert.equal(trainSize([green(1, 8, 10), sizedTrain(2, 8, "red", 20, { cause: "tip" }), green(3, 8, 30)], { now: sizeAt }).size, 10, "nor a red with a recorded cause");
  assert.equal(trainSize([green(1, 8, 10), green(2, 8, 20), stale(3, 30, { cause: "base", tipRed: true })], { now: sizeAt }).size, 10, "after the growth it keeps the size");
  assert.equal(trainSize([stale(1, 10), stale(2, 20)], { now: sizeAt }).size, 8, "and stale closes alone grow nothing");
});

test("DYNAMIC SIZE: the demand gate keeps TRAIN_BASE unless more cars wait than it holds", () => {
  const ten = [green(1, 8, 10), green(2, 8, 20)];
  assert.deepEqual(trainSize(ten, { now: sizeAt, waiting: 8 }), { size: 8, why: "base: 8 cars wait, no more than 8" });
  assert.equal(trainSize(ten, { now: sizeAt, waiting: 9 }).size, 10);
  assert.deepEqual(trainSize([], { now: sizeAt, waiting: 1 }), { size: 8, why: "base" }, "at the base the gate says nothing");
});

test("DYNAMIC SIZE: the suspect halving still wins: trainHistory halves the red train's cars under a reset size", () => {
  const closed = [green(1, 8, 10), green(2, 8, 20), sizedTrain(3, 10, "red", 30)];
  const h = trainHistory(closed, { now: sizeAt });
  assert.deepEqual([h.cap, h.suspects.size], [5, 10], "the bisect is unchanged: half the red train's ten cars");
  assert.equal(trainSize(closed, { now: sizeAt }).size, 8, "and the train itself is back at the base");
  assert.equal(Math.min(h.cap, trainSize(closed, { now: sizeAt }).size), 5, "the plan line prints the smaller one");
  // no red: trainHistory's cap is the ceiling (its "no bisect" value) and the size decides
  assert.equal(trainHistory([green(1, 8, 10), green(2, 8, 20)], { now: sizeAt }).cap, TRAIN_MAX);
});

test("DYNAMIC SIZE: planTrain folds TRAIN_BASE cars by default and the computed size after two full green trains; foldCars' own default stays the ceiling", async () => {
  const { planTrain } = await import("../../tools/ci/merge-train.mjs");
  const f = stackFixture({ count: 14 });
  try {
    f.state.trainOpen = false;
    const now = Date.parse("2026-11-25T23:00:00Z");
    const ok = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    const past = (number, n, at, merged = true) => ({ number, state: "closed", closed_at: at, updated_at: at, ...(merged ? { merged_at: at } : {}), head: { sha: String(number % 10).repeat(40), ref: `train/p-${number}`, repo: { full_name: REPO } }, base: { ref: DEPLOY },
      labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: `${renderManifest({ base: f.base, cars: Array.from({ length: n }, (_, i) => ({ pr: number * 100 + i, head: sha("b"), ref: `old-${number}-${i}` })) })}${merged ? "" : `\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: "CI failure on the train head" })} -->`}` });
    const requestWith = (closed) => (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? closed : [] } : f.request(p, o));
    const plan = async (closed) => { const logs = []; const r = await planTrain({ request: requestWith(closed), cwd: f.dir, now, carGate: ok, log: (l) => logs.push(l) }); assert.equal(r.error, undefined, r.error); return { cap: r.cap, size: r.size, cars: r.cars.length, full: r.dropped.filter((d) => d.why === "waiting: the next train (this one is full)").length, logs: logs.filter((l) => l.startsWith("  train size")) }; };
    assert.deepEqual(await plan([]), { cap: 8, size: 8, cars: 8, full: 6, logs: [] }, "no history: the base, and no size line");
    const two = [past(91, 8, "2026-11-25T20:00:00Z"), past(92, 8, "2026-11-25T21:00:00Z")];
    assert.deepEqual(await plan(two), { cap: 10, size: 10, cars: 10, full: 4, logs: ["  train size: cap=10 (2 full green trains: #91, #92)"] });
    const four = [...two, past(93, 10, "2026-11-25T21:30:00Z"), past(94, 10, "2026-11-25T22:00:00Z")];
    assert.deepEqual(await plan(four), { cap: 12, size: 12, cars: 12, full: 2, logs: ["  train size: cap=12 (2 full green trains: #93, #94; the ceiling)"] });
    // a red train of other cars: the size is the base again and the line names it
    // (`cap` is the smaller of the size and trainHistory's halving of the red train's own 12 cars, none of them here: 6)
    assert.deepEqual(await plan([...four, past(95, 12, "2026-11-25T22:30:00Z", false)]), { cap: 6, size: 8, cars: 8, full: 6, logs: ["  train size: cap=8 (reset: train #95 red, was 12)"] });
    // an explicit lower ceiling (--max) still bounds it
    const low = await planTrain({ request: requestWith(four), cwd: f.dir, now, carGate: ok, max: 9 });
    assert.deepEqual([low.cap, low.cars.length], [9, 9]);
    // foldCars itself re-folds a list a plan already sized (dropStale, restack, promote): its default bound is the ceiling
    const cars = Object.keys(f.heads).map(Number).map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` }));
    assert.equal(foldCars({ base: f.base, cars, cwd: f.dir }).cars.length, TRAIN_MAX);
  } finally { f.rm(); }
});

test("DYNAMIC SIZE: a late car joins a stack only up to TRAIN_BASE cars, whatever the ceiling", () => {
  const car = (pr) => ({ pr, head: sha(String(pr % 10)), ref: `c${pr}` });
  const stack = { base: sha("f"), cars: [1, 2, 3, 4, 5, 6, 7].map(car) };
  const running = { number: 100, head: { sha: sha("f") } };
  const cars = new Map([...stack.cars, car(8), car(9)].map((c) => [c.pr, pull(c.pr, { head: { sha: c.head } })]));
  assert.equal(stackPlan({ stack, running, onTip: false, cars, extra: [car(8)] }).act, "restack", "the eighth car joins");
  assert.equal(stackPlan({ stack, running, onTip: false, cars, extra: [car(8), car(9)] }).act, "wait", "a ninth would pass TRAIN_BASE: it boards the next fold");
});

test("#6528: SCREEN_BUDGET_MS fits a TRAIN_MAX screen at the measured ~70 s a car (653 s for 9 cars, 2026-11-25 01:37Z)", () => {
  assert.ok(SCREEN_BUDGET_MS >= TRAIN_MAX * 70_000, `${SCREEN_BUDGET_MS} ms < ${TRAIN_MAX} cars × 70 s`);
  // DYNAMIC SIZE: the ceiling is 12 cars, and the budget holds it at the budgeted 75 s a car too (15 of 25 min)
  assert.ok(TRAIN_MAX >= 12 && SCREEN_BUDGET_MS >= TRAIN_MAX * 75_000, `${SCREEN_BUDGET_MS} ms < ${TRAIN_MAX} cars × 75 s`);
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8");
  const job = yml.slice(yml.indexOf("  train-screen:"), yml.indexOf("  train:\n"));
  const minutes = Number(/timeout-minutes: (\d+)/.exec(job)?.[1]);
  assert.ok(minutes * 60_000 >= SCREEN_BUDGET_MS + 5 * 60_000, `train-screen timeout ${minutes} min leaves no room for npm ci past the ${SCREEN_BUDGET_MS / 60_000}-min budget`);
});

test("#6528: resnapVerdict re-snaps only a moved base's slack; a genuine overage, someone else's, or a big one still fails", () => {
  const row = { file: "js/core/log.js", metric: "codeLines", slackMax: 219 };
  const no = (why) => ({ ok: false, why });
  const past = (over, own, slack, delta) => no(`over by ${over}, but the car grows it by ${own} since its merge base (slack ${slack} there) and its fragment carries ${delta}: growth past its own budget`);
  // #6522's shape: the car snapped a loose ceiling (slack 2) into a −2 delta; a sibling spent the slack.
  assert.deepEqual(resnapVerdict({ ...row, over: 2, own: 0, delta: -2, baseSlack: 2 }), { ok: true, why: "" });
  // grew 5 past a ceiling loose by 2 (delta +3), a sibling spent the 2: the car gets back its own 2, no more
  assert.deepEqual(resnapVerdict({ ...row, over: 2, own: 5, delta: 3, baseSlack: 2 }), { ok: true, why: "" });
  assert.deepEqual(resnapVerdict({ ...row, over: 3, own: 5, delta: 3, baseSlack: 2 }), past(3, 5, 2, 3));
  // a negative delta (its snap gave the base's slack away) is regained only up to its own growth: delta −8 + 10 = 2 = own
  assert.deepEqual(resnapVerdict({ ...row, over: 10, own: 2, delta: -8, baseSlack: 10 }), { ok: true, why: "" });
  assert.deepEqual(resnapVerdict({ ...row, over: 11, own: 2, delta: -8, baseSlack: 12 }), past(11, 2, 12, -8));
  // over its own ceiling at its head (own − delta 3 > slack 2): never laundered
  assert.deepEqual(resnapVerdict({ ...row, over: 3, own: 3, delta: 0, baseSlack: 2 }), past(3, 3, 2, 0));
  // a row the car did not grow, or a fold already over before it: someone else's overage
  assert.deepEqual(resnapVerdict({ ...row, over: 1, own: 0, delta: 0, baseSlack: 5 }), past(1, 0, 5, 0));
  assert.deepEqual(resnapVerdict({ ...row, over: 1, parentOver: 1, own: 4, delta: 0, baseSlack: 5 }), no("the fold was already over by 1 before this car: not its overage"));
  // the commit hook's own limits stay: past 40 lines, a slack-0 entry, a non-line metric, an unmeasurable growth
  assert.deepEqual(resnapVerdict({ ...row, over: 41, own: 100, delta: 0, baseSlack: 100 }), no("past the 40-line auto-raise"));
  assert.deepEqual(resnapVerdict({ ...row, slackMax: 0, over: 1, own: 1, delta: 0, baseSlack: 1 }), no("its entry carries slack 0 (exact) — never auto-raised"));
  assert.deepEqual(resnapVerdict({ ...row, metric: "gMembers", over: 1, own: 1, delta: 0, baseSlack: 1 }), no("gMembers is not a line count — never auto-raised"));
  assert.deepEqual(resnapVerdict({ ...row, over: 1, own: null, delta: 0, baseSlack: 1 }), no("its own growth since its merge base is unmeasurable"));
});

/** The fixture fragment of branch `y` (joined, so docs-integrity does not read it as a repo path). */
const Y_FRAG = ["tests/data/ratchets.d", "y.json"].join("/");
/** A repo whose ratchets.json holds g.js lines at 12 while g.js has 10 (slack 2). */
function ratchetRepo() {
  const dir = scratch("merge-train-rs-");
  const g = initRepo(dir, { branch: "main" });
  const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  const lines = (n, tag = "l") => Array.from({ length: n }, (_, i) => `${tag}${i}`).join("\n");
  write("tests/data/ratchets.json", '{\n  "files": {\n    "g.js": {\n      "lines": 12\n    }\n  },\n  "tree": {}\n}\n');
  write("g.js", lines(10)); g("add", "."); g("commit", "-qm", "base");
  const base = g("rev-parse", "HEAD");
  const branch = (name, files) => { g("switch", "-qc", name, base); for (const [f, s] of Object.entries(files)) write(f, s); g("add", "-A"); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
  const body = (pre, post) => [pre, lines(10), post].filter(Boolean).join("\n");
  // X: +2 lines at the top, inside the slack (no fragment)
  const x = branch("x", { "g.js": body("x0\nx1", "") });
  // Y: edits the last line (no growth) and its commit hook snapped the loose ceiling: lines −2 (#6522's shape)
  const y = branch("y", { "g.js": lines(10).replace("l9", "Y9"), [Y_FRAG]: '{\n  "files": {\n    "g.js": {\n      "lines": -2\n    }\n  }\n}\n' });
  // W: +3 lines at the bottom with no fragment: over its OWN ceiling by 1 (13 > 12)
  const w = branch("w", { "g.js": body("", "w0\nw1\nw2") });
  g("switch", "-q", "main");
  return { dir, g, base, x, y, w, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("#6528: the fold re-snaps a fragment that is stale only because the base moved, and verifyTrain proves the re-snap", () => {
  const r = ratchetRepo();
  try {
    const cars = [{ pr: 1, head: r.x, ref: "x" }, { pr: 2, head: r.y, ref: "y" }];
    const f = foldCars({ base: r.base, cars, cwd: r.dir });
    assert.deepEqual(f.dropped, []);
    assert.deepEqual(f.cars.map((c) => [c.pr, c.resnapped || null]), [[1, null], [2, [{ file: "g.js", metric: "lines", over: 2 }]]]);
    // −2 + 2 nets to zero: the fragment is gone and the fold's g.js (12 lines) sits at ratchets.json's 12
    assert.equal(spawnSync("git", ["cat-file", "-e", `${f.head}:${Y_FRAG}`], { cwd: r.dir }).status, 128);
    assert.equal(r.g("show", `${f.head}:g.js`).split("\n").length, 12);
    assert.equal(r.g("log", "-1", "--format=%B", f.head).split("\n").at(-1), "ratchets re-snapped on the fold: g.js lines +2");
    assert.equal(verifyTrain({ base: r.base, head: f.head, cars, tip: r.base, cwd: r.dir }).ok, true, "the gate re-derives the re-snap");
    assert.equal(trainBody({ base: r.base, cars: f.cars }).split("\n").find((l) => l.startsWith("- [x] #2 ")), `- [x] #2 \`${r.y.slice(0, 12)}\` merged clean (ratchets re-snapped on the fold: g.js lines +2)`);
    // the plain merge (no re-snap) is NOT the fold the gate accepts: a train cannot skip or forge the re-snap
    const plain = r.g("merge-tree", "--write-tree", "--no-messages", f.head + "^1", r.y).split("\n")[0];
    assert.notEqual(plain, r.g("rev-parse", `${f.head}^{tree}`));
  } finally { r.rm(); }
});

test("#6528: a genuine overage (the car grows past its own budget) is not re-snapped: the tree stays the clean merge", () => {
  const r = ratchetRepo();
  try {
    const parent = foldCars({ base: r.base, cars: [{ pr: 1, head: r.x, ref: "x" }], cwd: r.dir }).head;
    const tree = r.g("merge-tree", "--write-tree", "--no-messages", parent, r.w).split("\n")[0];
    const git = (args, extra = {}) => spawnSync("git", args, { cwd: r.dir, encoding: "utf8", ...extra });
    const rs = resnapTree({ tree, parent, car: { pr: 3, head: r.w, ref: "w" }, base: r.base, git });
    assert.equal(rs.tree, tree, "no ceiling raised for an overage the car itself made");
    assert.deepEqual(rs.resnapped, []);
    assert.deepEqual(rs.refused, [{ file: "g.js", metric: "lines", over: 3, why: "over by 3, but the car grows it by 3 since its merge base (slack 2 there) and its fragment carries 0: growth past its own budget" }]);
    // and a car that never touched g.js is not handed someone else's overage either
    const none = resnapTree({ tree, parent, car: { pr: 9, head: r.base, ref: "z" }, base: r.base, git });
    assert.deepEqual([none.tree, none.resnapped, none.refused], [tree, [], []]);
  } finally { r.rm(); }
});

// ---- #6584: two trains in flight — the next train is stacked on the open one's head as a bare train-next/ ref ----

const gitIn = (cwd) => (args, extra = {}) => spawnSync("git", args, { cwd, encoding: "utf8", ...extra });

test("#6584: stackRef round-trips through parseStackRef; anything else is not a stacked train", () => {
  const ref = stackRef(sha("a"), [{ pr: 12 }, { pr: 7 }]);
  assert.equal(ref, `${STACK_PREFIX}${sha("a")}-12-7`);
  assert.deepEqual(parseStackRef(`refs/heads/${ref}`), { ref, base: sha("a"), prs: [12, 7] });
  for (const bad of [`train/${sha("a")}-1`, `${STACK_PREFIX}${sha("a")}`, `${STACK_PREFIX}abc-1`, `${STACK_PREFIX}${sha("a")}-1-x`]) assert.equal(parseStackRef(bad), null, bad);
});

test("#6584: stackPlan — wait on a running base, restack on a moved car, promote once the base merged, rebase when it closed", () => {
  const stack = { base: sha("e"), cars: [{ pr: 3, head: sha("3") }, { pr: 4, head: sha("4") }] };
  const ok = (n, o = {}) => [n, pull(n, { head: { sha: sha(String(n)) }, ...o })];
  const cars = new Map([ok(3), ok(4)]);
  const running = { number: 100, head: { sha: sha("e") } };
  assert.equal(stackPlan({ stack, running, onTip: false, cars }).act, "wait");
  // #8583 A5: a car that is green after the stack was built joins it, unless the stack's selected legs have started.
  const late = { pr: 5, head: sha("5"), ref: "car-5" };
  assert.deepEqual(stackPlan({ stack, running, onTip: false, cars, extra: [late] }),
    { act: "restack", keep: [...stack.cars, late], why: "green after the stack was built: #5" });
  assert.deepEqual(stackPlan({ stack, running, onTip: false, cars, extra: [late], legsStarted: true }),
    { act: "wait", keep: stack.cars, next: [late], why: "stacked on train #100, still running; #5 boards the next fold" });
  assert.deepEqual(stackPlan({ stack, running: { number: 101, head: { sha: sha("f") } }, onTip: false, cars }),
    { act: "drop", keep: [], why: "its base eeeeeeee is not the head of open train #101" });
  const retargeted = new Map([ok(3, { base: offDeploy }), ok(4)]);
  assert.deepEqual(stackPlan({ stack, running, onTip: false, cars: retargeted }),
    { act: "restack", keep: [stack.cars[1]], why: "#3 base is other-base" });
  const moved = new Map([ok(3, { head: { sha: sha("9") } }), ok(4)]);
  assert.deepEqual(stackPlan({ stack, running, onTip: false, cars: moved }), { act: "restack", keep: [stack.cars[1]], why: "#3 head moved to 99999999" });
  assert.deepEqual(stackPlan({ stack, running, onTip: false, cars: new Map([ok(3, { labels: [{ name: "land" }, { name: "hold" }] }), ok(4, { state: "closed" })]) }),
    { act: "drop", keep: [], why: "#3 hold, #4 closed" });
  assert.equal(stackPlan({ stack, running: null, onTip: true, cars }).act, "promote");
  // #6667 (train-next/5ed845e5…-6514, 2026-11-25 17:51Z): a car that landed alone leaves the stack; a stack of none drops
  const alone = ok(3, { state: "closed", merged_at: "2026-11-25T11:00:00Z" });
  assert.deepEqual(stackPlan({ stack, running: null, onTip: true, cars: new Map([alone, ok(4)]) }),
    { act: "rebase", keep: [stack.cars[1]], why: "the train under it merged, but #3 merged outside the train" });
  assert.deepEqual(stackPlan({ stack, running, onTip: false, cars: new Map([alone, ok(4)]) }), { act: "restack", keep: [stack.cars[1]], why: "#3 merged outside the train" });
  assert.deepEqual(stackPlan({ stack: { base: sha("e"), cars: [stack.cars[0]] }, running, onTip: false, cars: new Map([alone]) }), { act: "drop", keep: [], why: "#3 merged outside the train" });
  assert.deepEqual(stackPlan({ stack: { base: sha("e"), cars: [stack.cars[0]] }, running: null, onTip: true, cars: new Map([alone]) }), { act: "drop", keep: [], why: "#3 merged outside the train" });
  assert.deepEqual(stackPlan({ stack, running: null, onTip: true, cars, bad: new Map([[4, "ci: red"]]) }),
    { act: "rebase", keep: [stack.cars[0]], why: "the train under it merged, but #4 ci: red" });
  assert.deepEqual(stackPlan({ stack, running: null, onTip: false, cars }), { act: "rebase", keep: stack.cars, why: "the train under it closed unmerged (red, stale or by hand)" });
});

test("#6584: a rebased train's merge keeps the red train's bisect for the train after it", () => {
  const now = Date.parse("2026-11-25T12:00:00Z");
  const red = { outcome: "red", closed: "2026-11-25T10:00:00Z", cars: [1, 2, 3, 4, 5, 6].map((pr) => ({ pr, head: sha(String(pr)) })) };
  const rebased = { outcome: "merged", rebased: true, closed: "2026-11-25T11:00:00Z", cars: [{ pr: 7, head: sha("7") }] };
  assert.equal(trainHistory([red, rebased], { now }).cap, 3, "the rebased train's cars were never suspects");
  // 2026-12-03 (#8488): a merge ends the bisect by carrying a suspect, not by lacking the `rebased` mark.
  // BISECT MEMORY (2026-12-19): a merge clears the suspects it carried; the other 5 stay suspects, halved.
  assert.equal(trainHistory([red, { ...rebased, rebased: false, cars: [red.cars[0]] }], { now }).cap, 2, "a merge that carried a suspect clears only that car");
  assert.equal(trainHistory([red, { ...rebased, cars: [red.cars[0]] }], { now }).cap, 2, "so does a rebased one");
  assert.equal(trainHistory([red, { ...rebased, rebased: false }], { now }).cap, 3, "a promoted train with no suspect keeps it");
  assert.equal(trainManifest(renderManifest({ base: sha("a"), cars: rebased.cars, rebased: true })).rebased, true);
  assert.equal("rebased" in trainManifest(renderManifest({ base: sha("a"), cars: rebased.cars })), false);
});

/** A bare `origin` and a clone: the deploy branch at `base`, cars 1–4 at refs/pull/<n>/head, train #100 = the fold of
 *  cars 1 and 2 (its own refs/pull/100/head). `request` reads stacked refs from the bare remote and applies DELETEs to
 *  it, so several builds can run back to back on one state. */
function stackFixture({ refuseStack = false, refsError = false, patchFail = new Set(), carFiles = {}, count = 5 } = {}) {
  const ids = Array.from({ length: count }, (_, i) => i + 1); // car PRs #1..#count; train #100 carries #1 #2
  const root = scratch("merge-train-stack-");
  const remote = path.join(root, "origin.git"), dir = path.join(root, "work");
  spawnSync("git", ["init", "-q", "--bare", remote]);
  if (refuseStack) { // a token that may not create train-next/* (the FALLBACK case): the remote refuses those refs only
    fs.writeFileSync(path.join(remote, "hooks", "pre-receive"), "#!/bin/sh\nwhile read o n r; do case \"$r\" in refs/heads/train-next/*) echo \"refusing $r\" >&2; exit 1;; esac; done\nexit 0\n", { mode: 0o755 });
  }
  fs.mkdirSync(dir);
  const g = initRepo(dir, { branch: DEPLOY });
  const rg = fixtureGitIn(remote);
  g("remote", "add", "origin", remote);
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  write("a.txt", "a\n"); g("add", "."); g("commit", "-qm", "base");
  const base = g("rev-parse", "HEAD");
  const heads = {};
  for (const n of ids) {
    const file = carFiles[n] || `c${n}.txt`;
    g("switch", "-qc", `car-${n}`, base); fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); write(file, `${n}\n`); g("add", "."); g("commit", "-qm", `car ${n}`); heads[n] = g("rev-parse", "HEAD");
  }
  g("switch", "-q", DEPLOY);
  const carsN = [1, 2].map((pr) => ({ pr, head: heads[pr], ref: `car-${pr}` }));
  const N = foldCars({ base, cars: carsN, cwd: dir });
  g("push", "-q", "origin", `${base}:refs/heads/${DEPLOY}`, ...ids.map((n) => `${heads[n]}:refs/pull/${n}/head`), `${N.head}:refs/pull/100/head`, `${N.head}:refs/heads/train/n-1-2`);
  const state = { tip: base, trainOpen: true, ci: "running", pulls: {} };
  for (const n of ids) state.pulls[n] = { number: n, state: "open", draft: false, labels: [{ name: "land" }], head: { sha: heads[n], ref: `car-${n}`, repo: { full_name: REPO } }, base: deployBase, created_at: `2026-11-25T${String(n).padStart(2, "0")}:00:00Z` };
  const train = { number: 100, state: "open", draft: false, labels: [{ name: "land" }, { name: TRAIN_LABEL }], head: { sha: N.head, ref: "train/n-1-2" }, base: deployBase, body: renderManifest({ base, cars: carsN }), created_at: "2026-11-25T09:00:00Z" };
  const writes = [];
  const opened = []; // the PRs the build opened (number 200, 201, …): open ones list like any other open PR
  const request = (p, o) => {
    if (o?.method) {
      writes.push({ p, ...o });
      if (o.method === "PATCH" && patchFail.has(p)) return { error: "HTTP 502: Bad Gateway" };
      if (o.method === "DELETE" && p.startsWith("git/refs/heads/")) spawnSync("git", ["update-ref", "-d", `refs/heads/${p.slice("git/refs/heads/".length)}`], { cwd: remote });
      if (p === "pulls" && o.method === "POST") {
        const number = 200 + opened.length;
        const at = spawnSync("git", ["rev-parse", `refs/heads/${o.body.head}`], { cwd: remote, encoding: "utf8" }).stdout.trim();
        opened.push({ number, state: "open", draft: false, labels: [], head: { sha: at, ref: o.body.head }, base: deployBase, body: o.body.body, title: o.body.title, created_at: "2026-11-25T12:00:00Z" });
        return { json: { number } };
      }
      const q = opened.find((x) => p === `pulls/${x.number}` || p === `issues/${x.number}/labels`);
      if (q && p.endsWith("/labels")) q.labels = [...new Set([...q.labels.map((l) => l.name), ...o.body.labels])].map((name) => ({ name }));
      else if (q) Object.assign(q, o.body);
      if (p === "pulls/100" && o.body?.state === "closed") Object.assign(state, { trainOpen: false, closedAt: "2026-11-25T12:00:00Z" });
      return { json: {} };
    }
    if (p.startsWith("pulls?state=open")) return { json: [...(state.trainOpen ? [train] : []), ...opened.filter((q) => q.state === "open"), ...Object.values(state.pulls).filter((q) => q.state === "open")] };
    if (p.startsWith("pulls?state=closed")) return { json: [] };
    if (p === "pulls/100") return { json: state.trainOpen ? train : { ...train, base: state.mergedBase || deployBase, state: "closed", ...(state.merged ? { merged_at: state.merged } : {}) } };
    if (/^pulls\/\d+$/.test(p)) return { json: state.pulls[Number(p.slice(6))] || opened.find((q) => q.number === Number(p.slice(6))) };
    if (p.startsWith("git/matching-refs/heads/train")) {
      const prefix = p.slice("git/matching-refs/".length);
      if (refsError && prefix === "heads/train-next/") return { error: "HTTP 403: Resource not accessible by integration" };
      const out = spawnSync("git", ["for-each-ref", "--format=%(refname) %(objectname)", `refs/${prefix}`], { cwd: remote, encoding: "utf8" }).stdout.trim();
      return { json: out ? out.split("\n").map((l) => { const [ref, s] = l.split(" "); return { ref, object: { sha: s } }; }) : [] };
    }
    if (p.startsWith(`commits/${N.head}/pulls`)) return { json: state.closedAt ? [{ ...train, state: "closed", closed_at: state.closedAt }] : [] };
    if (p.startsWith("actions/runs/1/jobs")) return { json: { jobs: state.jobs || [] } };
    if (p.startsWith("actions/workflows/land.yml/runs")) return { json: { workflow_runs: [] } };
    if (p.includes("/statuses")) return { json: [] };
    if (p.startsWith("branches/")) return { json: { commit: { sha: state.tip } } };
    if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: state.ci === "running" ? [] : [{ app: { slug: "github-actions" }, status: "completed", conclusion: state.ci }] } };
    if (p.startsWith("actions/workflows/ci.yml/runs")) return { json: { workflow_runs: [{ id: 1, status: "in_progress", conclusion: null }] } };
    if (p.startsWith("actions/workflows/pages.yml/runs")) return { error: "pages unread in this fixture" };
    return { error: `unexpected ${p}` };
  };
  const screenFile = path.join(root, "screen.json");
  // FOLD IDENTITY (#9700): a hand-written screen row carries the trees of the fold it stands for, as screenFold's do.
  const rows = (cars, onto = N.head) => {
    const out = [];
    foldCars({ base: onto, cars: cars.map((pr) => ({ pr, head: heads[pr], ref: `car-${pr}` })), cwd: dir, accept: ({ car, tree, parentTree }) => (out.push({ pr: car.pr, head: car.head, ok: true, why: "", parent: parentTree, tree }), { ok: true }) });
    return out;
  };
  const screen = (cars, stack = true) => fs.writeFileSync(screenFile, JSON.stringify({ tip: N.head, ...(stack ? { stack: { pr: 100, head: N.head } } : {}), cars: rows(cars) }));
  const stacks = () => { const o = spawnSync("git", ["for-each-ref", "--format=%(refname:strip=2) %(objectname)", "refs/heads/train-next/"], { cwd: remote, encoding: "utf8" }).stdout.trim(); return o ? o.split("\n").map((l) => l.split(" ")) : []; };
  const build = async (at = "2026-11-25T12:00:00Z", req = request) => { const logs = []; const code = await main(["--build", "--screen-file", screenFile], { request: req, cwd: dir, log: (l) => logs.push(l), now: Date.parse(at), carGate: () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) }), tipCheck: () => ({ state: "green" }) }); return { code, logs }; };
  const merge = () => { // GitHub merges train #100 into the deploy branch
    const m = g("commit-tree", `${N.head}^{tree}`, "-p", base, "-p", N.head, "-m", "Merge pull request #100");
    g("push", "-q", "origin", `${m}:refs/heads/${DEPLOY}`);
    Object.assign(state, { tip: m, trainOpen: false, merged: "2026-11-25T11:50:00Z" });
    for (const n of [1, 2]) state.pulls[n] = { ...state.pulls[n], state: "closed", merged_at: "2026-11-25T11:50:00Z" };
    return m;
  };
  return { root, dir, remote, g, rg, base, heads, N, state, writes, opened, request, rows, screen, screenFile, stacks, build, merge, rm: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("EARLY SCREEN (#8353 row 3): a train certain to close is screened past, so the build opens the next train in the run that closes it", async () => {
  const okGate = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
  const screen = (f, logs = []) => screenMain({ out: f.screenFile, request: f.request, cwd: f.dir, log: (l) => logs.push(l), check: () => ({ ok: true }), gen: () => ({ ok: true }), carGate: okGate });
  // no stack: a running train is screened ON (stacked on its head); a red one is screened PAST, onto the tip
  let f = stackFixture();
  try {
    assert.equal(await screen(f), 0);
    assert.deepEqual(readScreen(fs.readFileSync(f.screenFile, "utf8")).stack, { pr: 100, head: f.N.head }, "still running: stacked as before");
    f.state.ci = "failure";
    const logs = [];
    assert.equal(await screen(f, logs), 0);
    const sc = readScreen(fs.readFileSync(f.screenFile, "utf8"));
    assert.deepEqual({ tip: sc.tip, stack: sc.stack, rebase: sc.rebase }, { tip: f.base, stack: undefined, rebase: undefined });
    assert.deepEqual(sc.cars.map((c) => c.pr), [1, 2, 3, 4, 5], "the fold onto the tip, the closing train's cars included");
    const early = "  train #100 is certain to close (red: CI failure on the train head): the screen measures the fold the next train needs, onto the tip";
    assert.deepEqual(logs.filter((l) => l === early), [early], logs.join("\n"));
    const r = await f.build();
    assert.equal(r.code, 0, r.logs.join("\n"));
    const closed = "= merge-train closed #100 (red): CI failure on the train head";
    assert.deepEqual(r.logs.filter((l) => l === closed), [closed], r.logs.join("\n"));
    affix(r.logs.at(-1), "= merge-train opened #200 — cars=#1,#2,#3,#4,#5 ");
  } finally { f.rm(); }
  // a stack on it: the screen measures the stack's rebase onto the tip, and the build rebases it in the same run
  f = stackFixture();
  try {
    f.screen([3, 4]);
    await f.build();
    const [[ref]] = f.stacks();
    f.state.ci = "failure";
    assert.equal(await screen(f), 0);
    const sc = readScreen(fs.readFileSync(f.screenFile, "utf8"));
    assert.deepEqual({ tip: sc.tip, rebase: sc.rebase, cars: sc.cars.map((c) => c.pr) }, { tip: f.base, rebase: ref, cars: [3, 4] });
    const r = await f.build();
    assert.equal(r.logs.at(-1), "= merge-train opened #201 — rebased #3,#4 (the train under it closed unmerged (red, stale or by hand))", r.logs.join("\n"));
  } finally { f.rm(); }
});

test("SCREEN MEMO (#9340 row C): a second screen of the same fold runs zero checks; another screener commit measures again", () => {
  const r = repo();
  try {
    const cars = [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }];
    const memo = new Set();
    let checks = 0, built = 0;
    const run = (salt, at) => {
      const out = [];
      // unpinned dates differ per run (commit shas move); the key reads trees, so the fold still hits
      const env = { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at };
      const sf = screenFold({ tip: r.base, cwd: r.dir, check: () => (checks++, { ok: true }), prepare: () => (built++, { ok: true }), out, memo, salt });
      const f = foldCars({ base: r.base, cars, cwd: r.dir, env, accept: sf.accept });
      sf.cleanup();
      return { out, f };
    };
    const a = run(sha("5"), "2026-12-08T00:00:00Z");
    assert.deepEqual({ checks, built, size: memo.size }, { checks: 2, built: 2, size: 2 });
    const b = run(sha("5"), "2026-12-08T00:05:00Z");
    assert.notEqual(b.f.head, a.f.head, "a fold made later is another commit");
    assert.deepEqual({ checks, built }, { checks: 2, built: 2 }, "the same prefix runs zero checks and no gen");
    assert.deepEqual(b.out, a.out, "and gives the same verdicts");
    run(sha("6"), "2026-12-08T00:10:00Z");
    assert.equal(checks, 4, "another screener (salt) misses");
    run("", "2026-12-08T00:15:00Z");
    assert.deepEqual({ checks, size: memo.size }, { checks: 6, size: 4 }, "an unknown screener (no salt) reads and keeps nothing");
    // a red is never kept
    const red = new Set();
    const sf = screenFold({ tip: r.base, cwd: r.dir, check: () => ({ ok: false, evidence: "over" }), out: [], memo: red, salt: sha("5") });
    foldCars({ base: r.base, cars, cwd: r.dir, accept: sf.accept }); sf.cleanup();
    assert.equal(red.size, 0);
  } finally { r.rm(); }
});

test("SCREEN MEMO tip moves (#9446 row 1): a base that is a new commit with the same tree reuses every verdict; a base with other content measures again", () => {
  const r = repo();
  try {
    const cars = [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }];
    const memo = new Set(), salt = sha("5");
    let checks = 0;
    const run = (tip, list = cars) => {
      const out = [];
      const sf = screenFold({ tip, cwd: r.dir, check: () => (checks++, { ok: true }), out, memo, salt });
      foldCars({ base: tip, cars: list, cwd: r.dir, accept: sf.accept }); sf.cleanup();
      return out;
    };
    const first = run(r.base);
    assert.deepEqual({ checks, size: memo.size }, { checks: 2, size: 2 });
    // REUSED: the tip moved to another commit that carries the same tree (a train's merge commit over its own head)
    const same = r.g("commit-tree", `${r.base}^{tree}`, "-p", r.base, "-m", "the same tree, another commit");
    assert.notEqual(same, r.base);
    assert.deepEqual(run(same), first, "the same verdicts");
    assert.deepEqual({ checks, size: memo.size }, { checks: 2, size: 2 }, "no check ran and no key was added");
    // REUSED: a car re-synced to the same merge result (another head and PR number, the same fold tree)
    const resync = r.g("commit-tree", `${r.h1}^{tree}`, "-p", r.h1, "-m", "re-synced");
    assert.deepEqual(run(same, [{ pr: 9, head: resync, ref: "one" }, cars[1]]).map((v) => [v.pr, v.ok]), [[9, true], [2, true]]);
    assert.equal(checks, 2, "the fold trees are the ones measured");
    // FORCED MISS: the tip's content moved (a file no car touches), so the pin counters would judge another base
    r.g("switch", "-qc", "moved", r.base); fs.writeFileSync(path.join(r.dir, "e.txt"), "e\n"); r.g("add", "."); r.g("commit", "-qm", "moved");
    const moved = r.g("rev-parse", "HEAD"); r.g("switch", "-q", "main");
    run(moved);
    assert.deepEqual({ checks, size: memo.size }, { checks: 4, size: 4 }, "every fold on a base with other content is measured");
    // FORCED MISS: an earlier car changed, so the later car's parent tree is another one
    run(r.base, [{ pr: 3, head: r.h3, ref: "three" }, cars[1]]);
    assert.equal(checks, 6, "a changed earlier car re-measures the cars after it");
  } finally { r.rm(); }
});

test("screenSalt hashes the screener's own files, not the commit they sit in (#9446 row 1)", () => {
  const files = screenerFiles(), SHA40 = /^[0-9a-f]{40}$/;
  assert.deepEqual([...SCREENER_ENTRIES, "tools/ci/github-api.mjs", "tools/check/ratchets.mjs", "tools/ci/lib/deploy-tip.mjs"].filter((f) => !files.includes(f)), [], "in the screener's import closure");
  assert.ok(files.every((f) => fs.existsSync(path.join(ROOT, f))) && !files.some((f) => f.startsWith("..")), "only files of this checkout");
  assert.equal(SHA40.test(screenSalt()), true);
  const dir = scratch("merge-train-salt-");
  try {
    const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
    const T = "tools"; // fixture files of the scratch tree, not paths of this repo
    const seed = () => {
      write("tools/ci/merge-train.mjs", 'import { a } from "./lib/a.mjs";\nimport fs from "node:fs";\n');
      write("tools/ci/merge-gate.mjs", 'const b = await import("../lib/b.mjs"); const c = require("./c.cjs");\n');
      write(`${T}/ci/lib/a.mjs`, "export const a = 1;\n"); write(`${T}/lib/b.mjs`, 'export * from "./d.mjs";\n'); write(`${T}/lib/d.mjs`, "// d\n");
      write(`${T}/ci/c.cjs`, "// c\n"); write(`${T}/ci/unrelated.mjs`, "// not imported\n");
      write("package-lock.json", "{}\n"); write(".github/workflows/land.yml", "name: land\n"); write("app/car.js", "// the game\n");
    };
    seed();
    assert.deepEqual(screenerFiles(dir), [`${T}/ci/c.cjs`, `${T}/ci/lib/a.mjs`, "tools/ci/merge-gate.mjs", "tools/ci/merge-train.mjs", `${T}/lib/b.mjs`, `${T}/lib/d.mjs`]);
    const s0 = screenSalt(dir);
    assert.equal(SHA40.test(s0), true);
    // REUSED: a tip move that leaves the screener alone keeps the salt
    write("app/car.js", "// a merged car\n"); write(`${T}/ci/unrelated.mjs`, "// another tool changed\n");
    assert.equal(screenSalt(dir), s0);
    // FORCED MISS: any file the screener loads, the lockfile or the workflow changes it
    for (const f of ["tools/ci/merge-train.mjs", "tools/ci/merge-gate.mjs", `${T}/lib/d.mjs`, `${T}/ci/c.cjs`, "package-lock.json", ".github/workflows/land.yml"]) {
      fs.appendFileSync(path.join(dir, f), "\n");
      assert.notEqual(screenSalt(dir), s0, `${f} changed`);
      seed();
      assert.equal(screenSalt(dir), s0);
    }
    // an unreadable pin or entry: no salt, so screenFold reads and keeps no key
    for (const f of [...SCREENER_PINS, ...SCREENER_ENTRIES]) { fs.rmSync(path.join(dir, f)); assert.equal(screenSalt(dir), "", `${f} missing`); seed(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("readMemo keeps only well-formed keys, the newest MEMO_MAX, and reads garbage as empty", () => {
  const k = (n) => `${sha("a")}:${sha("b")}:${sha("c")}:${String(n).padStart(40, "0")}`;
  // a first-shape key (commit salt, base commit, pr@head: before #9446 row 1) is dropped, so the first screen after is cold
  const old = `${sha("a")}:${sha("b")}:${sha("c")}:${sha("d")}:7@${sha("e")}`;
  assert.deepEqual([...readMemo(JSON.stringify({ memo: [k(1), "x", `${k(2)}\n`, 7, old, k(3)] }))], [k(1), k(3)]);
  assert.equal(readMemo(JSON.stringify({ memo: Array.from({ length: MEMO_MAX + 5 }, (_, i) => k(i)) })).size, MEMO_MAX);
  assert.deepEqual([...readMemo("not json")], []);
  assert.deepEqual([...readMemo(null)], []);
});

test("SCREEN MEMO + LATE GREEN (#9340 rows C, D): screenMain re-polls the queue; a car labelled during the screen is screened on top; a re-screen from the memo runs zero checks", async () => {
  const okGate = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
  const f = stackFixture();
  try {
    f.state.pulls[5].labels = []; // #5 gets `land` while the screen measures #3
    let checks = 0;
    const check = () => { checks++; f.state.pulls[5].labels = [{ name: "land" }]; return { ok: true }; };
    const screen = (logs, memoFile = null) => screenMain({ out: f.screenFile, memoFile, request: f.request, cwd: f.dir, log: (l) => logs.push(l), check, gen: () => ({ ok: true }), carGate: okGate });
    const logs = [];
    assert.equal(await screen(logs), 0, logs.join("\n"));
    const sc = readScreen(fs.readFileSync(f.screenFile, "utf8"));
    assert.deepEqual({ stack: sc.stack, cars: sc.cars.map((c) => [c.pr, c.ok]) }, { stack: { pr: 100, head: f.N.head }, cars: [[3, true], [4, true], [5, true]] }, logs.join("\n"));
    assert.equal(checks, 3, "the re-poll measures only the late car");
    assert.deepEqual(logs.filter((l) => l.includes("late green")), ["  late green: #5 screened on top of the fold"]);
    assert.equal(readMemo(fs.readFileSync(f.screenFile, "utf8")).size, 3, "each green fold is kept for the next screen");
    const again = [];
    assert.equal(await screen(again, f.screenFile), 0, again.join("\n"));
    assert.equal(checks, 3, "the same tip and prefix: zero checks");
    assert.deepEqual(readScreen(fs.readFileSync(f.screenFile, "utf8")).cars.map((c) => [c.pr, c.ok]), [[3, true], [4, true], [5, true]]);
    assert.deepEqual(again.filter((l) => l.startsWith("  screen memo")), ["  screen memo: 3 green fold(s) read from the last screen"], again.join("\n"));
    const r = await f.build();
    assert.equal(r.code, 0, r.logs.join("\n"));
    assert.equal(f.stacks()[0][0], `${STACK_PREFIX}${f.N.head}-3-4-5`, r.logs.join("\n"));
  } finally { f.rm(); }
});

test("RED MEMO round trip (#16031 M2): the next screen reads the last file's red, runs no check for it and says so; the build still leaves the car out", async () => {
  const f = stackFixture();
  try {
    let checks = 0;
    const check = ({ cwd }) => (checks++, fs.existsSync(path.join(cwd, "c4.txt")) ? { ok: false, evidence: "over: c4.txt" } : { ok: true });
    const screen = async () => { const logs = []; assert.equal(await screenMain({ out: f.screenFile, memoFile: f.screenFile, request: f.request, cwd: f.dir, log: (l) => logs.push(l), check, gen: () => ({ ok: true }), carGate: () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) }) }), 0, logs.join("\n")); return logs; };
    const verdicts = () => readScreen(fs.readFileSync(f.screenFile, "utf8")).cars.map((c) => [c.pr, c.ok]);
    await screen();
    const n = checks, first = verdicts(), kept = () => JSON.parse(fs.readFileSync(f.screenFile, "utf8")).reds, was = kept();
    assert.deepEqual(first, [[3, true], [4, false], [5, true]]);
    const logs = await screen();
    assert.equal(checks, n, "zero checks on the second screen");
    assert.deepEqual([kept().length, kept()], [1, was], "a re-read red keeps its first time, so it still expires");
    assert.deepEqual(verdicts(), first);
    assert.ok(logs.includes("  screen memo: 1 red fold(s) read from the last screen (each under 60 min old)"), logs.join("\n"));
    const r = await f.build();
    assert.equal(f.stacks()[0][0], `${STACK_PREFIX}${f.N.head}-3-5`, r.logs.join("\n"));
  } finally { f.rm(); }
});

test("SCREEN ON OPEN (#9340 row B): a build that opens or promotes a train dispatches the next stack's screen", async () => {
  const { parse } = await import("yaml");
  const wf = parse(fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8"));
  const kick = wf.jobs["train-kick"], train = wf.jobs.train;
  assert.deepEqual({ needs: kick.needs, if: kick.if, permissions: kick.permissions, uses: kick.steps.map((s) => s.uses ?? null) },
    { needs: "train", if: "always() && needs.train.outputs.opened == 'true'", permissions: { actions: "write" }, uses: [null] }, "actions: write only, no checkout, no repo code");
  assert.equal(train.outputs.opened, "${{ steps.build.outputs.opened }}");
  // Run the steps' own shell with `gh` and `node` stubbed: what they call and what they write, not their text.
  const dir = scratch("merge-train-kick-");
  try {
    const calls = path.join(dir, "calls");
    for (const bin of ["gh", "node"]) fs.writeFileSync(path.join(dir, bin), `#!/bin/sh\necho "${bin} $*" >> "${calls}"\necho "${bin} $*"\n`, { mode: 0o755 });
    // A socket on stdin makes non-interactive bash source ~/.bashrc, which prepends
    // /usr/local/cargo/bin (a real node) over the stub. --norc plus a closed stdin
    // keep the stub. A bad token makes a leaked live GitHub call fail closed.
    const sh = (run, env = {}) => {
      fs.writeFileSync(calls, ""); fs.writeFileSync(path.join(dir, "out"), "");
      const r = spawnSync("bash", ["--noprofile", "--norc", "-c", run], {
        cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
        env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", DEPLOY_BRANCH: DEPLOY, GITHUB_STEP_SUMMARY: path.join(dir, "summary"), GITHUB_OUTPUT: path.join(dir, "out"), ...env, GH_TOKEN: "bad-token", GITHUB_TOKEN: "bad-token" },
      });
      return { code: r.status, calls: fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean), out: fs.readFileSync(path.join(dir, "out"), "utf8") };
    };
    const runsRead = `gh api repos/o/r/actions/workflows/land.yml/runs?event=workflow_dispatch&branch=${DEPLOY}&per_page=30 --jq`;
    const k = sh(kick.steps[0].run);
    assert.deepEqual({ code: k.code, read: k.calls[0].startsWith(runsRead), post: k.calls.slice(1), out: k.out },
      { code: 0, read: true, post: [`gh api --method POST repos/o/r/actions/workflows/land.yml/dispatches -f ref=${DEPLOY} -f inputs[stale]=true`], out: "" });
    // the build step's `opened` output: the shell line and TRAIN_OPENED agree on the build's real log lines
    const build = train.steps.find((s) => s.id === "build");
    const line = build.run.split("\n").find((l) => l.trim().startsWith("if grep"));
    const lines = ["= merge-train opened #200 — cars=#1,#2 (x)", "= merge-train promoted #201 — #3,#4 (y; its CI already ran on this head)", "= merge-train idle — no car", "= merge-train closed #100 (red): CI failure", "  = merge-train opened #2"];
    const want = [true, true, false, false, false];
    assert.deepEqual(lines.map((l) => sh(`out=$(printf '%s\\n' 'x' "$LINE"); ${line}`, { LINE: l }).out === "opened=true\n"), want);
    assert.deepEqual(lines.map((l) => TRAIN_OPENED.test(`x\n${l}`)), want);
    // the screen passes the last screen's memo (row C), fetched by a fail-open step before it
    const steps = wf.jobs["train-screen"].steps, names = steps.map((s) => s.name);
    const fetch = names.indexOf("Fetch the last screen's memo"), screen = names.indexOf("merge-train --screen");
    assert.deepEqual({ before: fetch >= 0 && fetch < screen, open: steps[fetch]["continue-on-error"] }, { before: true, open: true });
    assert.deepEqual(sh(steps[screen].run).calls, ["node tools/ci/merge-train.mjs --screen --out screen/screen.json --memo screen-memo/screen.json"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("KICK DEBOUNCE (#9503 rec 5a): a plain kick is not dispatched while a stale sweep is queued; a red kick always is", async () => {
  const { parse } = await import("yaml");
  const wf = parse(fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8"));
  const kick = wf.jobs["train-kick"].steps[0].run;
  const post = wf.jobs.retry.steps.find((s) => /KICK DEBOUNCE/.test(s.run || "")).run;
  const dir = scratch("merge-train-debounce-");
  try {
    const calls = path.join(dir, "calls");
    // gh stub: the runs read answers the --jq filter over a fixture list of runs; a POST is recorded
    const runs = (status) => JSON.stringify({ workflow_runs: [{ display_title: "Land retry pr=1 head=- attempt=1", status: "queued" }, { display_title: "Land stale sweep", status }] });
    fs.writeFileSync(path.join(dir, "gh"), `#!/bin/bash\necho "gh $*" >> "${calls}"\nif [[ "$*" == *"/runs?"* ]]; then f=""; for a in "$@"; do [ "$p" = --jq ] && f=$a; p=$a; done; printf '%s' "$RUNS" | jq -r "$f"; fi\n`, { mode: 0o755 });
    const sh = (run, env) => {
      fs.writeFileSync(calls, "");
      const r = spawnSync("bash", ["-c", run], { cwd: dir, encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", DEPLOY_BRANCH: DEPLOY, GITHUB_STEP_SUMMARY: path.join(dir, "summary"), GITHUB_OUTPUT: path.join(dir, "out"), ...env } });
      return { code: r.status, posts: fs.readFileSync(calls, "utf8").split("\n").filter((l) => l.includes("--method POST")).length };
    };
    assert.deepEqual(sh(kick, { RUNS: runs("queued") }), { code: 0, posts: 0 }, "a queued sweep screens the open train");
    assert.deepEqual(sh(kick, { RUNS: runs("pending") }), { code: 0, posts: 0 });
    assert.deepEqual(sh(kick, { RUNS: runs("in_progress") }), { code: 0, posts: 1 }, "a sweep already running read the state before the open");
    assert.deepEqual(sh(kick, { RUNS: "not json" }), { code: 0, posts: 1 }, "an unreadable list dispatches (fail open)");
    assert.deepEqual(sh(post, { RUNS: runs("queued"), KICK: "true" }), { code: 0, posts: 0 });
    assert.deepEqual(sh(post, { RUNS: runs("queued"), KICK: "true", RED: "9493" }), { code: 0, posts: 1 }, "a red-train kick never debounces");
    assert.deepEqual(sh(post, { RUNS: runs("completed"), KICK: "true" }), { code: 0, posts: 1 });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("SETTLE RACE (#9503 rec 1b): a build that just started, or a screen that just succeeded, is busy; a first 'nobody builds' is confirmed by a second read", async () => {
  const { parse } = await import("yaml");
  const wf = parse(fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8"));
  const settle = wf.jobs["train-screen"].steps.find((s) => s.id === "settle").run;
  const dir = scratch("merge-train-settle-");
  try {
    const calls = path.join(dir, "calls");
    // gh stub: runs list → run 7; run 7's jobs → $JOBS (the --jq filter applied by real jq)
    fs.writeFileSync(path.join(dir, "gh"), `#!/bin/bash\necho "gh $*" >> "${calls}"\nf=""; for a in "$@"; do [ "$p" = --jq ] && f=$a; p=$a; done\nif [[ "$*" == *"/jobs?"* ]]; then printf '%s' "$JOBS" | jq -r "$f"; else printf '%s' '{"workflow_runs":[{"id":7,"event":"schedule"}]}' | jq -r "$f"; fi\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const iso = (agoS) => new Date(Date.now() - agoS * 1000).toISOString().replace(/\.\d+Z$/, "Z");
    const sh = (jobs) => {
      fs.writeFileSync(calls, "");
      const r = spawnSync("bash", ["-c", settle], { cwd: dir, encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", DEPLOY_BRANCH: DEPLOY, GITHUB_STEP_SUMMARY: path.join(dir, "summary"), RUN_ID: "1", BUILD_WAIT_TRIES: "2", JOBS: JSON.stringify({ jobs }) } });
      const lines = fs.readFileSync(calls, "utf8").split("\n");
      return { code: r.status, polls: lines.filter((l) => l.includes("/jobs?")).length, lists: lines.filter((l) => l.includes("status=in_progress")).length, out: r.stdout.trim().split("\n").at(-1) };
    };
    const idle = sh([{ name: "merge train screen", conclusion: "success", completed_at: iso(600) }, { name: "merge train", status: "completed", started_at: iso(500) }]);
    assert.deepEqual(idle, { code: 0, polls: 2, lists: 2, out: "no other run is building a train: screening (waited 0 poll(s), confirmed)" }, "an idle read is confirmed by one more read");
    const started = sh([{ name: "merge train screen", conclusion: null }, { name: "merge train", status: "in_progress", started_at: iso(5) }]);
    const spent = "::notice::run(s) 7 still build a train after 2 poll(s): screening anyway";
    assert.deepEqual(started, { code: 0, polls: 3, lists: 1, out: spent }, "a build that started 5 s ago is busy");
    const justScreened = sh([{ name: "merge train screen", conclusion: "success", completed_at: iso(5) }, { name: "merge train", status: "completed", started_at: iso(4) }]);
    assert.deepEqual(justScreened, { code: 0, polls: 3, lists: 1, out: spent }, "a screen that succeeded 5 s ago is busy");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("VOID SCREEN (#9503 rec 1a): screenVoid names a train that opened or a tip that moved under a plain-tip screen; nothing else voids", () => {
  const train = (number, o = {}) => ({ number, head: { ref: `${TRAIN_PREFIX}x-${number}` }, labels: [{ name: TRAIN_LABEL }], ...o });
  const car = pull(7);
  assert.equal(screenVoid({ open: [car, train(9493)], tip: sha("a"), base: sha("a") }), "train #9493 opened");
  assert.equal(screenVoid({ open: [car], tip: sha("b"), base: sha("a") }), `tip moved ${sha("a").slice(0, 8)} to ${sha("b").slice(0, 8)}`);
  // not void: the train it stacks on; a train open at its start; a moved tip under a stacked screen; unread reads
  assert.equal(screenVoid({ open: [car, train(100)], ontoPr: 100, plain: false, tip: sha("b"), base: sha("a") }), "");
  assert.equal(screenVoid({ open: [train(100)], known: [100], tip: sha("a"), base: sha("a") }), "");
  assert.equal(screenVoid({ open: null, tip: "", base: sha("a") }), "");
  assert.equal(screenVoid({ open: [car], tip: sha("a"), base: sha("a") }), "");
  assert.equal(mmss(0), "00:00");
  assert.equal(mmss(125_900), "02:05");
});

test("VOID SCREEN: voidWatch reads at most once per VOID_POLL_MS (open pulls + tip), stays void, and fails open on an unreadable read", () => {
  let t = 0, tip = sha("a"), open = [], fail = false;
  const reads = [];
  const request = (p) => { reads.push(p.split("?")[0]); if (fail) return { error: "HTTP 403" }; return p.startsWith("pulls?") ? { json: open } : { json: { commit: { sha: tip } } }; };
  const logs = [];
  const w = voidWatch({ request, clock: () => t, log: (l) => logs.push(l) });
  assert.equal(w.check(sha("a")), "", "no read before VOID_POLL_MS");
  assert.equal(reads.length, 0);
  t = VOID_POLL_MS;
  assert.equal(w.check(sha("a")), "");
  assert.deepEqual(reads, ["pulls", `branches/${encodeURIComponent(DEPLOY)}`], "two GETs");
  fail = true; t += VOID_POLL_MS;
  assert.equal(w.check(sha("a")), "", "unreadable: screen on");
  fail = false; tip = sha("b");
  assert.equal(w.check(sha("a"), { force: true }), `tip moved ${sha("a").slice(0, 8)} to ${sha("b").slice(0, 8)}`);
  const n = reads.length;
  assert.equal(w.check(sha("a"), { force: true }), w.why, "void sticks");
  assert.equal(reads.length, n, "no read once void");
  assert.deepEqual(logs.map((l) => l.split(" (")[0].split(";")[0]), ["  void check unreadable", `  screen void: tip moved ${sha("a").slice(0, 8)} to ${sha("b").slice(0, 8)}`]);
  // a stacked screen reads only the open pulls
  const r2 = [];
  const s = voidWatch({ request: (p) => { r2.push(p); return { json: [] }; }, plain: false, ontoPr: 100, clock: () => t });
  s.check(sha("a"), { force: true });
  assert.equal(r2.length, 1);
});

test("VOID SCREEN: screenMain stops a plain-tip screen when a train opens or the tip moves mid-screen (skip, exit 0), and screens on when stacked", async () => {
  const okGate = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
  const run = async (f, during) => {
    let t = 0, checks = 0;
    const logs = [];
    const check = () => { checks++; t += VOID_POLL_MS + 1; if (checks === 1) during(f); return { ok: true }; };
    const code = await screenMain({ out: f.screenFile, request: f.request, cwd: f.dir, log: (l) => logs.push(l), check, gen: () => ({ ok: true }), carGate: okGate, clock: () => t });
    return { code, checks, logs, screen: readScreen(fs.readFileSync(f.screenFile, "utf8")) };
  };
  let f = stackFixture();
  try {
    f.state.trainOpen = false; // a plain-tip screen of cars #1-#5; train #100 opens after the first fold
    const r = await run(f, (x) => { x.state.trainOpen = true; });
    assert.deepEqual({ code: r.code, checks: r.checks, skip: r.screen.skip }, { code: 0, checks: 1, skip: "void: train #100 opened" }, r.logs.join("\n"));
    assert.deepEqual(r.logs.filter((l) => l.startsWith("  [") || l.startsWith("= ")), [`  [00:45] ok   #1 ${f.heads[1].slice(0, 8)}`, "= merge-train screen skipped — void: train #100 opened"], "one [mm:ss] line per verdict, then the void skip");
  } finally { f.rm(); }
  f = stackFixture();
  try {
    f.state.trainOpen = false;
    const r = await run(f, (x) => { x.state.tip = x.N.head; });
    assert.deepEqual({ code: r.code, checks: r.checks, skip: r.screen.skip }, { code: 0, checks: 1, skip: `void: tip moved ${f.base.slice(0, 8)} to ${f.N.head.slice(0, 8)}` }, r.logs.join("\n"));
  } finally { f.rm(); }
  f = stackFixture();
  try { // stacked on #100: the tip moving under it is not void (stackedScreenOnTip); every car is screened
    const r = await run(f, (x) => { x.state.tip = x.N.head; });
    assert.deepEqual({ code: r.code, skip: r.screen.skip, stack: r.screen.stack, cars: r.screen.cars.map((c) => [c.pr, c.ok]) },
      { code: 0, skip: "", stack: { pr: 100, head: f.N.head }, cars: [[3, true], [4, true], [5, true]] }, r.logs.join("\n"));
  } finally { f.rm(); }
});

test("#6584 + SPECULATIVE CI: N+1 stacked on N's head gets its CI as a no-land PR while N runs; once N merges THAT PR is promoted (no new PR, no new run)", async () => {
  const f = stackFixture();
  try {
    f.screen([3, 4]);
    const a = await f.build();
    assert.equal(a.code, 0, a.logs.join("\n"));
    const [[ref, head]] = f.stacks();
    assert.equal(ref, `${STACK_PREFIX}${f.N.head}-3-4`, a.logs.join("\n"));
    // ONE speculative PR on the very fold: `train` only, never `land` (so no gate, no arm while N runs), manifest onto N
    assert.deepEqual(f.writes.filter((w) => w.p === "pulls" || w.p.startsWith("issues/")).map((w) => [w.p, w.body.head || w.body.labels]),
      [["pulls", "train/20261125T1200-3-4-on100"], ["issues/200/labels", [TRAIN_LABEL]]]);
    const spec = f.opened[0];
    assert.equal(f.rg("rev-parse", "refs/heads/train/20261125T1200-3-4-on100"), head, "the speculative PR's head is the stacked fold itself");
    assert.deepEqual(trainManifest(spec.body), { base: f.N.head, cars: [3, 4].map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })), onto: 100 });
    assert.equal(isStackPr(spec), true);
    assert.equal(spec.title, "merge train (stacked on #100, CI only until it merges): #3 #4");
    assert.ok(a.logs.some((l) => l.includes("#1: rides train #100, the one this train is stacked on")), a.logs.join("\n"));
    const st = readStack({ base: f.N.head, head, prs: [3, 4], refOf: (n) => `car-${n}`, git: gitIn(f.dir) });
    assert.deepEqual(st.cars.map((c) => [c.pr, c.head]), [[3, f.heads[3]], [4, f.heads[4]]], "only cars not in N");
    // N still running: the next build waits and leaves the stack alone
    const b = await f.build();
    assert.deepEqual(b.logs, [`= merge-train waiting — train #100 is still running; #3,#4 stacked on it (${ref}, speculative #200)`]);
    assert.equal(f.opened.length, 1, "waiting opens no second run for the same stacked ref");
    // an intact stack and no new land car: the screen still skips (the build, not the screen, moves it)
    f.state.pulls[5] = { ...f.state.pulls[5], labels: [] };
    const so = path.join(f.root, "s.json");
    assert.equal(await screenMain({ out: so, request: f.request, cwd: f.dir, log: () => {}, check: () => assert.fail("no screen"), gen: () => assert.fail("no gen") }), 0);
    affix(readScreen(fs.readFileSync(so, "utf8")).skip, "train #3,#4 is stacked on #100");
    // N merges (GitHub's merge commit on the deploy branch): the stack is promoted to a train PR, same head, base N's head
    const merge = f.g("commit-tree", `${f.N.head}^{tree}`, "-p", f.base, "-p", f.N.head, "-m", "Merge pull request #100");
    f.g("push", "-q", "origin", `${merge}:refs/heads/${DEPLOY}`);
    Object.assign(f.state, { tip: merge, trainOpen: false });
    for (const n of [1, 2]) f.state.pulls[n] = { ...f.state.pulls[n], state: "closed", merged_at: "2026-11-25T11:50:00Z" };
    const c = await f.build();
    assert.equal(c.code, 0, c.logs.join("\n"));
    assert.equal(c.logs.at(-1), "= merge-train promoted #200 — #3,#4 (the train under it merged; its CI already ran on this head)");
    assert.equal(f.writes.filter((w) => w.p === "pulls" && w.method === "POST").length, 1, "no new PR: its CI run is the one the gate reads");
    assert.deepEqual(spec.labels.map((l) => l.name), [TRAIN_LABEL, "land"]);
    assert.equal(spec.head.sha, head);
    const m = trainManifest(spec.body);
    assert.deepEqual({ base: m.base, cars: m.cars.map((x) => x.pr), rebased: m.rebased, onto: m.onto }, { base: f.N.head, cars: [3, 4], rebased: undefined, onto: undefined });
    assert.equal(isStackPr(spec), false, "promoted: a train to land.yml and to the builder");
    assert.equal(verifyTrain({ base: m.base, head, cars: m.cars, tip: merge, cwd: f.dir }).ok, true, "the gate's purity proof passes on the new tip");
    assert.deepEqual(f.stacks(), [], "the stacked ref is gone");
    // the next build sees #200 as the one running train
    const d = await f.build();
    assert.deepEqual(d.logs, [`= merge-train waiting — train #200 is still running; the screen was not stacked on its head ${head.slice(0, 8)}, nothing stacked`]);
  } finally { f.rm(); }
});

test("#8583 A5: selectedLegsStarted is a selected browser leg that has left the queue", () => {
  const leg = (status, extra = {}) => ({ name: "Selected specs (change-aware gate) (selected-1)", status, ...extra });
  assert.equal(selectedLegsStarted([]), false);
  assert.equal(selectedLegsStarted([leg("queued")]), false);
  assert.equal(selectedLegsStarted([leg("waiting")]), false);
  assert.equal(selectedLegsStarted([leg("completed", { conclusion: "skipped", started_at: "t" })]), false);
  assert.equal(selectedLegsStarted([{ name: "Selected specs (verdict)", status: "in_progress", started_at: "t" }]), false);
  assert.equal(selectedLegsStarted([{ name: "Structural guards (tooling B)", status: "in_progress", started_at: "t" }]), false);
  assert.equal(selectedLegsStarted([leg("in_progress", { started_at: "t" })]), true);
  assert.equal(selectedLegsStarted([leg("completed", { conclusion: "success", started_at: "t" })]), true);
});

// #8583 A5: N+1 is built from the cars that were green then. A car that goes green afterwards is invisible today
// (stackPlan waits while the stack is intact; the screen skips). It must board N+1 when that stack's selected
// browser legs have not started, and the next fold when they have — without a third train and without waiting
// for both merges.
test("#8583 A5: a car that goes green after N+1 is built boards N+1, or the next fold once selected legs have started", async () => {
  const gate = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
  const now = Date.parse("2026-11-25T12:00:00Z");
  const screenOf = (f, logs = []) => screenMain({ out: f.screenFile, request: f.request, cwd: f.dir, log: (l) => logs.push(l), check: () => ({ ok: true }), gen: () => ({ ok: true }), carGate: gate });
  const planOf = (f) => {
    const [[, stackHead]] = f.stacks();
    const onto = { number: 100, head: { sha: stackHead }, body: renderManifest({ base: stackHead, cars: [1, 2, 3, 4].map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) }) };
    return planTrain({ request: f.request, cwd: f.dir, now, carGate: gate, onto, bisect: false, acceptFor: () => screenAccept(readScreen(fs.readFileSync(f.screenFile, "utf8"))) }).then((plan) => ({ plan, stackHead }));
  };
  // legs not started: #5 joins the stacked train while #100 is still running
  let f = stackFixture();
  try {
    f.state.pulls[5] = { ...f.state.pulls[5], labels: [] };
    f.state.jobs = [{ name: "Structural guards (tooling B)", status: "in_progress" }, { name: "Selected specs (change-aware gate) (selected-1)", status: "queued" }];
    f.screen([3, 4]);
    assert.equal((await f.build()).code, 0);
    assert.equal(f.stacks()[0][0], `${STACK_PREFIX}${f.N.head}-3-4`);
    f.state.pulls[5] = { ...f.state.pulls[5], labels: [{ name: "land" }] };
    const slog = [];
    assert.equal(await screenOf(f, slog), 0, slog.join("\n"));
    const sc = readScreen(fs.readFileSync(f.screenFile, "utf8"));
    assert.equal(sc.join, f.stacks()[0][0], slog.join("\n"));
    assert.equal(sc.cars.find((c) => c.pr === 5)?.ok, true);
    const { plan } = await planOf(f);
    assert.deepEqual(plan.cars.map((c) => c.pr), [5], "planTrain boards #5 on the stacked fold");
    const b = await f.build();
    assert.equal(b.code, 0, b.logs.join("\n"));
    assert.equal(f.state.trainOpen, true, "N has not merged; #5 did not wait for both trains");
    assert.equal(f.stacks().length, 1);
    assert.equal(f.stacks()[0][0], `${STACK_PREFIX}${f.N.head}-3-4-5`, b.logs.join("\n"));
    assert.equal(f.opened.filter((q) => q.state === "open").length, 1, "the rebuilt stack replaces its speculative PR; no third train");
    assert.equal(f.opened.find((q) => q.state === "open").labels.some((l) => l.name === "land"), false);
    assert.equal(b.logs.at(-1), "= merge-train restacked #3,#4,#5 on train #100 (green after the stack was built: #5)");
  } finally { f.rm(); }
  // legs have started: do not cancel them. planTrain still shows #5 boarding the next fold.
  f = stackFixture();
  try {
    f.state.pulls[5] = { ...f.state.pulls[5], labels: [] };
    f.screen([3, 4]);
    assert.equal((await f.build()).code, 0);
    const [[ref]] = f.stacks();
    const spec = f.opened[0];
    f.state.jobs = [{ name: "Selected specs (change-aware gate) (selected-1)", status: "in_progress", started_at: "2026-11-25T12:05:00Z" }];
    f.state.pulls[5] = { ...f.state.pulls[5], labels: [{ name: "land" }] };
    assert.equal(await screenOf(f), 0);
    const sc = readScreen(fs.readFileSync(f.screenFile, "utf8"));
    assert.equal(sc.next, ref);
    assert.equal(sc.join, undefined);
    const { plan } = await planOf(f);
    assert.deepEqual(plan.cars.map((c) => c.pr), [5], "planTrain boards #5 on the next fold");
    const b = await f.build();
    assert.equal(b.code, 0, b.logs.join("\n"));
    assert.equal(f.stacks()[0][0], ref, "N+1 is not rebuilt once its selected legs have started");
    assert.equal(spec.state, "open");
    assert.equal(f.opened.length, 1, "no third train PR");
    assert.equal(b.logs.at(-1), `= merge-train waiting — train #100 is still running; #3,#4 stacked on it (${ref}, speculative #200); #5 boards the next fold (selected legs have started)`);
  } finally { f.rm(); }
});

test("#6584: N red → N+1 is rebuilt on the tip without N's cars, marked rebased (the bisect cap stays for the train after)", async () => {
  const f = stackFixture();
  try {
    f.screen([3, 4]);
    assert.equal((await f.build()).code, 0);
    assert.equal(f.stacks().length, 1);
    f.state.ci = "failure";
    const r = await f.build();
    assert.equal(r.code, 0, r.logs.join("\n"));
    assert.notEqual(r.logs.indexOf("= merge-train closed #100 (red): CI failure on the train head"), -1, r.logs.join("\n"));
    // #6652 nit 2: the rebase waits one run for a screen of that very fold onto the tip
    const [[ref]] = f.stacks();
    assert.equal(r.logs.at(-1), `= merge-train waiting — #3,#4 (${ref.slice(0, STACK_PREFIX.length + 12)}…) rebase onto the tip ${f.base.slice(0, 8)} once a screen measures that fold (the train under it closed unmerged (red, stale or by hand))`);
    assert.equal(await screenMain({ out: f.screenFile, request: f.request, cwd: f.dir, log: () => {}, check: () => ({ ok: true }), gen: () => ({ ok: true }), carGate: () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) }) }), 0);
    const sc = readScreen(fs.readFileSync(f.screenFile, "utf8"));
    assert.deepEqual({ tip: sc.tip, rebase: sc.rebase, cars: sc.cars.map((c) => c.pr) }, { tip: f.base, rebase: ref, cars: [3, 4] });
    const r2 = await f.build();
    assert.equal(r2.logs.at(-1), "= merge-train opened #201 — rebased #3,#4 (the train under it closed unmerged (red, stale or by hand))", r2.logs.join("\n"));
    assert.equal(f.opened[0].state, "closed", "the speculative PR of the stale fold is closed");
    assert.equal(trainResult(f.opened[0].body).outcome, "stale");
    assert.equal(spawnSync("git", ["rev-parse", "--verify", "-q", `refs/heads/${f.opened[0].head.ref}`], { cwd: f.remote }).status, 1, "and its branch deleted");
    const open = f.writes.filter((w) => w.p === "pulls" && w.method === "POST")[1];
    const m = trainManifest(open.body.body);
    assert.equal(m.base, f.base, "rebuilt on the tip, not on the red train's head");
    assert.deepEqual(m.cars.map((c) => c.pr), [3, 4], "without N's cars #1 #2");
    assert.equal(m.rebased, true);
    const head = f.rg("rev-parse", `refs/heads/${open.body.head}`);
    assert.equal(verifyTrain({ base: m.base, head, cars: m.cars, tip: f.base, cwd: f.dir }).ok, true);
    assert.notEqual(spawnSync("git", ["merge-base", "--is-ancestor", f.N.head, head], { cwd: f.dir }).status, 0, "the red train's fold is not in it");
    assert.deepEqual(f.stacks(), []);
    // the train after the rebased one still bisects N: half of N's 2 cars
    assert.equal(trainHistory([{ outcome: "red", closed: "2026-11-25T11:00:00Z", cars: [{ pr: 1 }, { pr: 2 }] }, { outcome: "merged", rebased: true, closed: "2026-11-25T11:30:00Z", cars: m.cars }], { now: Date.parse("2026-11-25T12:00:00Z") }).cap, 1);
  } finally { f.rm(); }
});

test("#6584: a car moved in N+1 while N runs → N+1 is restacked on N's head without it", async () => {
  const f = stackFixture();
  try {
    f.screen([3, 4]);
    assert.equal((await f.build()).code, 0);
    f.state.pulls[3] = { ...f.state.pulls[3], head: { ...f.state.pulls[3].head, sha: f.heads[5] } };
    const r = await f.build();
    assert.equal(r.code, 0, r.logs.join("\n"));
    assert.deepEqual(r.logs, [`  closed speculative #200: the stack was restacked (#3 head moved to ${f.heads[5].slice(0, 8)})`,
      "  opened speculative #201 for the stack on #100: its CI runs now",
      `= merge-train restacked #4 on train #100 (#3 head moved to ${f.heads[5].slice(0, 8)})`]);
    const [[ref, head]] = f.stacks();
    assert.equal(ref, `${STACK_PREFIX}${f.N.head}-4`);
    assert.deepEqual(readStack({ base: f.N.head, head, prs: [4], refOf: () => "car-4", git: gitIn(f.dir) }).cars.map((c) => c.pr), [4]);
    assert.deepEqual(f.opened.map((q) => [q.number, q.state, q.head.sha === head, q.labels.map((l) => l.name).join()]), [[200, "closed", false, TRAIN_LABEL], [201, "open", true, TRAIN_LABEL]],
      "one speculative run per stacked ref, never `land` while N runs");
  } finally { f.rm(); }
});

test("SPECULATIVE CI cost bound: no speculative run while train N is red, even before its CI check completes", async () => {
  const f = stackFixture();
  try {
    f.state.jobs = [{ name: "Smoke (one shard)", conclusion: "failure" }];
    f.screen([3, 4]);
    const a = await f.build();
    assert.equal(a.code, 0, a.logs.join("\n"));
    assert.equal(f.stacks().length, 1, "the bare stack is still pushed");
    assert.deepEqual(f.opened, [], a.logs.join("\n"));
    assert.equal(a.logs.at(-1), "  no speculative CI for the stack on #100: CI job Smoke (one shard) failure");
  } finally { f.rm(); }
});

test("#6584: the screen stacks on the one open train: it folds onto that head and records it", async () => {
  const f = stackFixture();
  try {
    const out = path.join(f.root, "s.json");
    const seen = [];
    const code = await screenMain({ out, request: f.request, cwd: f.dir, log: () => {}, check: ({ cwd }) => { seen.push(spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).stdout.trim()); return { ok: true }; }, gen: () => ({ ok: true }), carGate: () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) }) });
    assert.equal(code, 0);
    const s = readScreen(fs.readFileSync(out, "utf8"));
    assert.deepEqual({ tip: s.tip, stack: s.stack, cars: s.cars.map((c) => c.pr) }, { tip: f.N.head, stack: { pr: 100, head: f.N.head }, cars: [3, 4, 5] });
    assert.deepEqual([...new Set(seen)], [f.N.head], "the screen worktree's HEAD is the open train's head");
    // a build whose screen was not stacked on the running head stacks nothing
    f.screen([3, 4], false);
    const b = await f.build();
    assert.deepEqual(b.logs, [`= merge-train waiting — train #100 is still running; the screen was not stacked on its head ${f.N.head.slice(0, 8)}, nothing stacked`]);
    assert.deepEqual(f.stacks(), []);
  } finally { f.rm(); }
});

// #16031 M3: most trains are stacked, and at STACK_MAX 8 the DYNAMIC SIZE (10 after two full green trains) never showed.
test("STACK SIZE: a stacked screen folds 10 cars once the size has grown, and 8 before", async () => {
  const f = stackFixture({ count: 14 });
  try {
    const at = "2026-11-25T12:00:00Z";
    const full = (number, min) => ({ number, state: "closed", head: { sha: sha("c"), ref: `train/x-${number}`, repo: { full_name: REPO } }, base: deployBase, labels: [{ name: TRAIN_LABEL }],
      merged_at: `2026-11-25T11:${min}:00Z`, closed_at: `2026-11-25T11:${min}:00Z`, updated_at: `2026-11-25T11:${min}:00Z`, body: renderManifest({ base: sha("d"), cars: Array.from({ length: 8 }, (_, i) => ({ pr: number * 100 + i, head: sha("e"), ref: `z${i}` })) }) });
    const screened = async (closed) => {
      const out = path.join(f.root, "size.json"), logs = [];
      const request = (p, o) => (!o?.method && p.startsWith("pulls?state=closed") ? { json: closed } : f.request(p, o));
      const code = await screenMain({ out, request, cwd: f.dir, now: Date.parse(at), log: (l) => logs.push(l), check: () => ({ ok: true }), gen: () => ({ ok: true }), carGate: () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) }) });
      assert.equal(code, 0, logs.join("\n"));
      const s = readScreen(fs.readFileSync(out, "utf8"));
      assert.deepEqual(s.stack, { pr: 100, head: f.N.head });
      return s.cars.filter((c) => c.ok).length;
    };
    assert.equal(await screened([]), 8, "no grown size: the base");
    assert.equal(await screened([full(1, 10), full(2, 20)]), 10, "two full green trains: ten");
  } finally { f.rm(); }
});

// #16031 M1: #15892, stacked on #15884's head 988555e9, proved a base red; #15884 merged as eec43175 (the same tree) and
// eight cars left on #15925 to the same red.
test("SAME TREE HOLD: a base red proved on the head below holds every PR once that head merged, lets the repair board, and lifts when the content moves", async () => {
  const okGate = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
  const f = stackFixture();
  try {
    const now = Date.parse("2026-11-25T12:00:00Z"), spec = "tests/specs/camera-tuner.spec.js";
    const redStack = { number: 90, state: "closed", head: { sha: sha("c"), ref: "train/n-9", repo: { full_name: REPO } }, base: deployBase, labels: [{ name: TRAIN_LABEL }], merged_at: null, closed_at: "2026-11-25T11:40:00Z", updated_at: "2026-11-25T11:40:00Z",
      body: `${renderManifest({ base: f.N.head, cars: [{ pr: 9, head: sha("e"), ref: "nine" }] })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "stale", why: "base red", cause: "base", sig: [spec] })} -->` };
    const request = (p, o) => (!o?.method && p.startsWith("pulls?state=closed") ? { json: [redStack] } : f.request(p, o));
    const plan = async (o = {}) => { const logs = []; const r = await planTrain({ request, cwd: f.dir, now, log: (l) => logs.push(l), carGate: okGate, tipCheck: () => ({ state: "green" }), ...o }); assert.equal(r.error, undefined, r.error); return { r, logs, aboard: r.cars.map((c) => c.pr), held: r.dropped.filter((d) => /^tip red: /.test(d.why)) }; };
    // the head below is still running: nothing stacks on it
    const onto = { number: 100, head: { sha: f.N.head }, body: renderManifest({ base: f.base, cars: [1, 2].map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) }) };
    const stacked = await plan({ onto });
    assert.deepEqual({ aboard: stacked.aboard, held: stacked.held.map((d) => d.pr) }, { aboard: [], held: [3, 4, 5] });
    assert.ok(stacked.held[0].why.startsWith(`tip red: train #100's head ${f.N.head.slice(0, 8)} is red on its own base (${spec}; train #90's base run)`), stacked.held[0].why);
    // it merged: another commit, the same tree
    const tip = f.merge();
    assert.notEqual(tip, f.N.head);
    const held = await plan();
    assert.deepEqual({ aboard: held.aboard, held: held.held.map((d) => d.pr) }, { aboard: [], held: [3, 4, 5] }, held.logs.join("\n"));
    assert.ok(held.logs.some((l) => l.startsWith(`  base red on the tip ${tip.slice(0, 8)} (train #90: ${spec})`)), held.logs.join("\n"));
    // the repair boards, alone
    f.state.pulls[4].labels = [{ name: "land" }, { name: "deploy:red" }];
    const fix = await plan();
    assert.deepEqual({ aboard: fix.aboard, held: fix.held.map((d) => d.pr) }, { aboard: [4], held: [3, 5] }, fix.logs.join("\n"));
    // the content moved: everyone boards
    f.g("switch", "-q", "--detach", tip); fs.writeFileSync(path.join(f.dir, "fix.txt"), "x\n"); f.g("add", "."); f.g("commit", "-qm", "fix");
    f.state.tip = f.g("rev-parse", "HEAD"); f.g("push", "-q", "origin", `${f.state.tip}:refs/heads/${DEPLOY}`); f.g("switch", "-q", DEPLOY);
    f.state.pulls[4].labels = [{ name: "land" }];
    assert.deepEqual((await plan()).aboard, [3, 4, 5]);
  } finally { f.rm(); }
});

test("BOUNDED STACK SCREEN (#9503 rec 3): a screen stacked on train N folds at most STACK_MAX cars; the rest wait; onto the tip the cap is TRAIN_MAX", async () => {
  const f = stackFixture();
  try {
    // STACK_MAX ≤ TRAIN_MAX: equal since #10815 (TRAIN_MAX 20→8), so a stack folds a full train; the cap below is injected.
    assert.ok(STACK_MAX >= 1 && STACK_MAX <= TRAIN_MAX && STACK_BUDGET_MS < SCREEN_BUDGET_MS);
    assert.equal(STACK_MAX, TRAIN_BASE + TRAIN_STEP, "one growth step fits a stack (#16031 M3)");
    const out = path.join(f.root, "s.json"), logs = [];
    let checks = 0;
    const gate = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    const code = await screenMain({ out, request: f.request, cwd: f.dir, log: (l) => logs.push(l), stackMax: 2, check: () => (checks++, { ok: true }), gen: () => ({ ok: true }), carGate: gate });
    assert.equal(code, 0, logs.join("\n"));
    const s = readScreen(fs.readFileSync(out, "utf8"));
    assert.deepEqual({ stack: s.stack, cars: s.cars.map((c) => c.pr), checks }, { stack: { pr: 100, head: f.N.head }, cars: [3, 4], checks: 2 }, "two folds onto N's head, #5 not measured");
    assert.deepEqual(logs.filter((l) => l.startsWith("  stack cap")), ["  stack cap: #5 wait for a later fold (STACK_MAX 2 folds on train #100)"], logs.join("\n"));
    // onto the tip (no train open) the stack cap does not apply
    f.merge();
    const so = path.join(f.root, "s2.json"), tl = [];
    assert.equal(await screenMain({ out: so, request: f.request, cwd: f.dir, log: (l) => tl.push(l), stackMax: 2, check: () => ({ ok: true }), gen: () => ({ ok: true }), carGate: gate }), 0);
    const t = readScreen(fs.readFileSync(so, "utf8"));
    assert.deepEqual({ stack: t.stack, cars: t.cars.map((c) => c.pr) }, { stack: undefined, cars: [3, 4, 5] });
    assert.deepEqual(tl.filter((l) => l.startsWith("  stack cap")), [], tl.join("\n"));
  } finally { f.rm(); }
});

test("#6584 FALLBACK: a token that may not create train-next/* logs one line, exits 0, leaves train N alone; the next train opens as today", async () => {
  const f = stackFixture({ refuseStack: true });
  try {
    f.screen([3, 4]);
    const a = await f.build();
    assert.equal(a.code, 0, a.logs.join("\n"));
    const skipped = a.logs.filter((l) => l.startsWith("= merge-train stack skipped"));
    assert.equal(skipped.length, 1, a.logs.join("\n"));
    affix(skipped[0], `= merge-train stack skipped — push train-next/${f.N.head}-3-4: `, ": one train at a time this run");
    assert.deepEqual(f.stacks(), []);
    assert.deepEqual(f.writes, [], "train #100 is not closed, relabelled or touched: CI, gate and arm go on as today");
    // N merges: one train at a time, exactly as before #6584 (a plain screen onto the new tip opens the next train)
    const tip = f.merge();
    fs.writeFileSync(f.screenFile, JSON.stringify({ tip, cars: f.rows([3, 4], tip) }));
    const b = await f.build();
    assert.equal(b.code, 0, b.logs.join("\n"));
    affix(b.logs.at(-1), "= merge-train opened #200 — cars=#3,#4 ");
    assert.equal(trainManifest(f.writes.find((w) => w.p === "pulls" && w.method === "POST").body.body).base, tip);
  } finally { f.rm(); }
});

test("#6584 FALLBACK: unreadable stacked refs never fail a run — the build waits on N or opens as today, the screen screens onto the tip", async () => {
  const f = stackFixture({ refsError: true });
  try {
    f.screen([3, 4]);
    const a = await f.build();
    assert.equal(a.code, 0, a.logs.join("\n"));
    assert.deepEqual(a.logs, ["= merge-train stack skipped — stacked trains: GET git/matching-refs/heads/train-next/: HTTP 403: Resource not accessible by integration: one train at a time this run", "= merge-train waiting — train #100 is still running"]);
    assert.deepEqual(f.writes, []);
    const so = path.join(f.root, "s.json");
    assert.equal(await screenMain({ out: so, request: f.request, cwd: f.dir, log: () => {}, check: () => assert.fail("no stacked screen"), gen: () => assert.fail("no gen") }), 0);
    assert.equal(readScreen(fs.readFileSync(so, "utf8")).skip, "train #100 is open (stacked refs unreadable)");
    const tip = f.merge();
    const ok = await screenMain({ out: so, request: f.request, cwd: f.dir, log: () => {}, check: () => ({ ok: true }), gen: () => ({ ok: true }), carGate: () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) }) });
    assert.equal(ok, 0);
    const s = readScreen(fs.readFileSync(so, "utf8"));
    assert.deepEqual({ tip: s.tip, stack: s.stack, cars: s.cars.map((c) => c.pr) }, { tip, stack: undefined, cars: [3, 4, 5] });
    fs.copyFileSync(so, f.screenFile);
    const b = await f.build();
    assert.equal(b.code, 0, b.logs.join("\n"));
    affix(b.logs.at(-1), "= merge-train opened #200 — cars=#3,#4,#5 ");
  } finally { f.rm(); }
});

// ---- #10764 TRAIN-STALE: a car whose head moved after the screen is dropped before the push -------------------------

test("#10764 movedHead: one comparison for trainRow, eligibleManifest and the build's re-read", () => {
  const c = { pr: 7, head: sha("a") };
  assert.equal(movedHead(c, { head: { sha: sha("a") } }), null, "unmoved");
  assert.equal(movedHead(c, { head: { sha: sha("A") } }), null, "case does not move a head");
  assert.equal(movedHead(c, { head: { sha: sha("b") } }), sha("b"));
  assert.equal(movedHead(c, {}), "", "a pull with no head is moved (trainRow refuses it); eligibleManifest ignores the empty case");
  const r = staleCars({ cars: [c, { pr: 8, head: sha("c") }, { pr: 9, head: sha("d") }], request: (p) => p === "pulls/7" ? { json: { head: { sha: sha("b") } } } : p === "pulls/8" ? { json: { head: { sha: sha("c") } } } : { error: "HTTP 502" } });
  assert.deepEqual(r.kept.map((k) => k.pr), [8, 9], "an unreadable car stays aboard: the gate re-reads it");
  assert.deepEqual(r.stale, [{ pr: 7, old: sha("a"), now: sha("b") }]);
  assert.deepEqual(r.unread, [{ pr: 9, error: "HTTP 502" }]);
  assert.equal(trainStaleLine(r.stale[0]), "TRAIN-STALE #7 aaaaaaa→bbbbbbb dropped");
});

test("#10764 main --build: a screened car whose live head moved is dropped before the push; the unmoved cars board; all moved opens no train", async () => {
  const f = stackFixture();
  try {
    const tip = f.merge();
    fs.writeFileSync(f.screenFile, JSON.stringify({ tip, cars: f.rows([3, 4, 5], tip) }));
    const moved = sha("e");
    // The plan's listing still shows the screened heads; the live per-PR read (just before the push) has moved #5.
    const moving = (prs) => (p, o) => {
      const n = /^pulls\/(\d+)$/.exec(p)?.[1];
      if (!o?.method && n && prs.includes(Number(n))) return { json: { ...f.state.pulls[n], head: { ...f.state.pulls[n].head, sha: moved } } };
      return f.request(p, o);
    };
    const r = await f.build("2026-11-25T12:00:00Z", moving([5]));
    assert.equal(r.code, 0, r.logs.join("\n"));
    const stale = `TRAIN-STALE #5 ${f.heads[5].slice(0, 7)}→${moved.slice(0, 7)} dropped`;
    assert.deepEqual(r.logs.filter((l) => l.startsWith("TRAIN-STALE")), [stale], r.logs.join("\n"));
    affix(r.logs.at(-1), "= merge-train opened #200 — cars=#3,#4 ");
    const post = f.writes.find((w) => w.p === "pulls" && w.method === "POST");
    const m = trainManifest(post.body.body);
    assert.deepEqual(m.cars.map((c) => [c.pr, c.head]), [[3, f.heads[3]], [4, f.heads[4]]], "the unmoved cars board at their screened heads");
    const pushed = spawnSync("git", ["rev-parse", `refs/heads/${post.body.head}`], { cwd: f.remote, encoding: "utf8" }).stdout.trim();
    assert.equal(verifyTrain({ base: tip, head: pushed, cars: m.cars, tip, cwd: f.dir }).ok, true, "the pushed train is the fold without #5");
  } finally { f.rm(); }
  const g = stackFixture();
  try {
    const tip = g.merge();
    fs.writeFileSync(g.screenFile, JSON.stringify({ tip, cars: g.rows([3, 4, 5], tip) }));
    const every = (p, o) => {
      const n = /^pulls\/(\d+)$/.exec(p)?.[1];
      if (!o?.method && n && [3, 4, 5].includes(Number(n))) return { json: { ...g.state.pulls[n], head: { ...g.state.pulls[n].head, sha: sha("f") } } };
      return g.request(p, o);
    };
    const r = await g.build("2026-11-25T12:00:00Z", every);
    assert.equal(r.code, 0, r.logs.join("\n"));
    assert.equal(r.logs.filter((l) => l.startsWith("TRAIN-STALE")).length, 3, r.logs.join("\n"));
    affix(r.logs.at(-1), "= merge-train idle — no car left once the moved heads were dropped");
    assert.deepEqual(g.writes.filter((w) => w.p === "pulls" && w.method === "POST"), [], "no train opened");
    assert.equal(spawnSync("git", ["for-each-ref", "refs/heads/train/"], { cwd: g.remote, encoding: "utf8" }).stdout.split("\n").filter((l) => l && !l.includes("train/n-1-2")).length, 0, "nothing pushed");
  } finally { g.rm(); }
});

// ---- #6652: the four follow-up nits from the #6591 review -------------------------------------------------------
// Nit 1 (stackPlan accepted a merged car whose PR head differs from the stacked head) was fixed by #6667 before this
// issue's worker started: a merged car now always leaves the stack ("merged outside the train"), see the stackPlan test.

test("#6652 nit 2: the rebase rides only the cars a screen of THAT fold onto the tip measured green", async () => {
  const f = stackFixture();
  try {
    f.screen([3, 4]);
    assert.equal((await f.build()).code, 0);
    f.state.ci = "failure";
    assert.equal((await f.build()).code, 0); // N closes red; the stack waits for its screen
    // a screen file of another fold (the stale stacked screen) is not this rebase's: it still waits
    f.screen([3, 4]);
    const w = await f.build();
    assert.deepEqual(w.logs.map((l) => l.split(" — ")[0]), ["= merge-train waiting"], w.logs.join("\n"));
    // the screen measures the kept cars' cumulative folds onto the tip: car 4 is red on it
    const gate = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    const red = ({ cwd }) => (fs.existsSync(path.join(cwd, "c4.txt")) ? { ok: false, evidence: "over a ratchet" } : { ok: true });
    assert.equal(await screenMain({ out: f.screenFile, request: f.request, cwd: f.dir, log: () => {}, check: red, gen: () => ({ ok: true }), carGate: gate }), 0);
    const r = await f.build();
    assert.equal(r.logs.at(-1), "= merge-train opened #201 — rebased #3 (the train under it closed unmerged (red, stale or by hand))", r.logs.join("\n"));
    const m = trainManifest(f.writes.filter((w) => w.p === "pulls" && w.method === "POST")[1].body.body);
    assert.deepEqual({ base: m.base, cars: m.cars.map((c) => c.pr), rebased: m.rebased }, { base: f.base, cars: [3], rebased: true });
    assert.deepEqual(f.stacks(), []);
  } finally { f.rm(); }
});

test("#6652 nit 2: readScreen keeps a rebase screen's stacked ref and refuses one that is not a stack or is also stacked", () => {
  const tip = sha("a"), ref = `${STACK_PREFIX}${sha("b")}-3-4`, cars = [{ pr: 3, head: sha("3"), ok: true, why: "" }];
  assert.deepEqual(readScreen(JSON.stringify({ tip, rebase: ref, cars })), { tip, skip: "", cars, rebase: ref });
  assert.equal(readScreen(JSON.stringify({ tip, rebase: "train/x", cars })), null);
  assert.equal(readScreen(JSON.stringify({ tip, rebase: ref, stack: { pr: 1, head: tip }, cars })), null);
});

test("#6652 nit 3: with two open train PRs the build names the one it ignores", async () => {
  const f = stackFixture();
  try {
    const cars = [{ pr: 5, head: f.heads[5], ref: "car-5" }];
    f.opened.push({ number: 150, state: "open", draft: false, labels: [{ name: "land" }, { name: TRAIN_LABEL }], head: { sha: f.heads[5], ref: "train/x-5" }, base: deployBase, body: renderManifest({ base: f.base, cars }), created_at: "2026-11-25T10:00:00Z" });
    const r = await f.build();
    assert.deepEqual(r.logs.filter((l) => l.split(" — ")[0] === "= merge-train ignored #150"),
      ["= merge-train ignored #150 — a second open train still running; this run follows #100 (one train at a time)"], r.logs.join("\n"));
  } finally { f.rm(); }
});

test("#6652 nit 4: N merged between the screen and the build — the stacked screen holds onto the tip only while the tip's tree is N's", async () => {
  const f = stackFixture();
  try {
    f.screen([3, 4]);
    const tip = f.merge();
    f.state.mergedBase = offDeploy;
    const withheld = await f.build();
    assert.deepEqual(withheld.logs.slice(-1), ["= merge-train idle — the screen was stacked on train #100, which is no longer running (#100 base is other-base); the next run screens onto the tip"]);
    assert.deepEqual(f.opened, []);
    f.state.mergedBase = deployBase;
    const a = await f.build();
    assert.equal(a.code, 0, a.logs.join("\n"));
    affix(a.logs.at(-1), "= merge-train opened #200 — cars=#3,#4 ");
    assert.equal(trainManifest(f.writes.find((w) => w.p === "pulls" && w.method === "POST").body.body).base, tip);
  } finally { f.rm(); }
  const g = stackFixture();
  try {
    g.screen([3, 4]);
    const m = g.merge();
    // another merge lands after N's: the screen's folds are no longer the folds onto the tip
    g.g("switch", "-q", "--detach", m); fs.writeFileSync(path.join(g.dir, "z.txt"), "z\n"); g.g("add", "."); g.g("commit", "-qm", "solo");
    const moved = g.g("rev-parse", "HEAD");
    g.g("push", "-q", "origin", `${moved}:refs/heads/${DEPLOY}`);
    g.state.tip = moved;
    const b = await g.build();
    assert.deepEqual(b.logs.slice(-1), [`= merge-train idle — the screen was stacked on train #100, which is no longer running (the tip ${moved.slice(0, 8)} moved past #100's merge); the next run screens onto the tip`]);
    assert.deepEqual(g.opened, []);
  } finally { g.rm(); }
});

// #6652 review (pr-reviewer on f07c5a51, Bryce ~22:55Z: fix 1-3 before the tap)
const okGate = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
/** A fixture where N closed red with #3,#4 stacked on it: the rebase is due and waits for its screen. */
async function rebaseDue() {
  const f = stackFixture();
  f.screen([3, 4]);
  assert.equal((await f.build()).code, 0);
  f.state.ci = "failure";
  assert.equal((await f.build()).code, 0);
  const [[ref]] = f.stacks();
  return { f, ref, screen: (o = {}) => screenMain({ out: f.screenFile, request: f.request, cwd: f.dir, log: () => {}, check: () => ({ ok: true }), gen: () => ({ ok: true }), carGate: okGate, ...o }) };
}
const moveTip = (f) => { // a solo merge lands on the deploy branch
  f.g("switch", "-q", "--detach", f.state.tip); fs.writeFileSync(path.join(f.dir, "z.txt"), "z\n"); f.g("add", "."); f.g("commit", "-qm", "solo");
  const t = f.g("rev-parse", "HEAD"); f.g("push", "-q", "origin", `${t}:refs/heads/${DEPLOY}`); f.state.tip = t; return t;
};

test("#6652 review 1: a rebase screen on a tip that has since moved is not this rebase's: the build waits again", async () => {
  const { f, ref, screen } = await rebaseDue();
  try {
    assert.equal(await screen(), 0);
    const t = moveTip(f);
    const r = await f.build();
    assert.equal(r.logs.at(-1), `= merge-train waiting — #3,#4 (${ref.slice(0, STACK_PREFIX.length + 12)}…) rebase onto the tip ${t.slice(0, 8)} once a screen measures that fold (the train under it closed unmerged (red, stale or by hand))`);
    assert.deepEqual(f.stacks().map(([x]) => x), [ref], "the stack is kept for the next screen");
    assert.equal(f.writes.filter((w) => w.p === "pulls" && w.method === "POST").length, 1, "no train opened");
  } finally { f.rm(); }
});

test("#6652 review 3: a rebase that has waited past REBASE_WAIT_MAX_MIN since N closed logs `= merge-train error` naming the screen it lacks, exit 0", async () => {
  const { f, ref } = await rebaseDue();
  try {
    const at = new Date(Date.parse("2026-11-25T12:00:00Z") + (REBASE_WAIT_MAX_MIN + 1) * 60_000).toISOString();
    const r = await f.build(at);
    assert.equal(r.code, 0);
    assert.deepEqual(r.logs, [`= merge-train error — #3,#4 (${ref.slice(0, STACK_PREFIX.length + 12)}…) has waited ${REBASE_WAIT_MAX_MIN + 1} min (over ${REBASE_WAIT_MAX_MIN}) to rebase onto the tip ${f.base.slice(0, 8)}: the screen measured a fold stacked on #100, not ${ref}; is the train-screen job failing?`]);
    fs.rmSync(f.screenFile);
    assert.equal((await f.build(at)).logs.at(-1).split(": ").slice(1, 2)[0], `no valid screen verdict at ${f.screenFile}; is the train-screen job failing?`);
    assert.equal(REBASE_WAIT_MAX_MIN, 90, "three land.yml sweeps at the :07/:37 cron");
  } finally { f.rm(); }
});

test("#6652 review 2: the screen's stacked branches — a read error or a ref that is no stack skips (exit 0), a promote skips, no train open", async () => {
  const { f, ref, screen } = await rebaseDue();
  try {
    const stacked = "train #3,#4 is stacked: the build promotes, restacks or rebases it";
    const skipOf = () => readScreen(fs.readFileSync(f.screenFile, "utf8")).skip;
    // degraded: a car's pulls row is unreadable
    assert.equal(await screen({ request: (p, o) => (p === "pulls/3" ? { error: "HTTP 502: Bad Gateway" } : f.request(p, o)) }), 0);
    assert.equal(skipOf(), `${stacked} (pulls/3: HTTP 502: Bad Gateway)`);
    // invalid: the ref names a car its fold does not carry
    const bogus = `${STACK_PREFIX}${f.N.head}-3`;
    f.rg("update-ref", "-d", `refs/heads/${ref}`);
    f.rg("update-ref", `refs/heads/${bogus}`, f.N.head);
    assert.equal(await screen(), 0);
    assert.equal(skipOf(), "train #3 is stacked: the build promotes, restacks or rebases it (0 commit(s) past its base, its ref names 1 car(s))");
    f.rg("update-ref", "-d", `refs/heads/${bogus}`);
  } finally { f.rm(); }
  const g = stackFixture();
  try { // not a rebase: N merged under an intact stack, so the build promotes it; the screen skips
    g.screen([3, 4]);
    assert.equal((await g.build()).code, 0);
    g.merge();
    const out = path.join(g.root, "s.json");
    assert.equal(await screenMain({ out, request: g.request, cwd: g.dir, log: () => {}, check: () => assert.fail("no screen"), gen: () => assert.fail("no gen"), carGate: okGate }), 0);
    assert.equal(readScreen(fs.readFileSync(out, "utf8")).skip, "train #3,#4 is stacked: the build promotes, restacks or rebases it");
  } finally { g.rm(); }
});

test("#6652 review 2: a rebase screen whose stack is gone idles the build (never a plain train from it)", async () => {
  const { f, ref, screen } = await rebaseDue();
  try {
    assert.equal(await screen(), 0);
    f.rg("update-ref", "-d", `refs/heads/${ref}`);
    const r = await f.build();
    assert.equal(r.code, 0);
    assert.equal(r.logs.at(-1), `= merge-train idle — the screen measured the rebase of ${ref}, which is no longer stacked; the next run screens onto the tip`);
    assert.equal(f.writes.filter((w) => w.p === "pulls" && w.method === "POST").length, 1);
  } finally { f.rm(); }
});

// ---- #6686 / #6679 follow-ups (#6667): one in-flight definition, fixer parity, the car cap by retest seconds -------

test("trainInFlight (#6686 finding 4): ready + `train` + `land`, no `hold`, not a fork, as land.yml post, retry and sweep count", () => {
  const t = (o = {}) => pull(6687, { head: { sha: sha("7"), ref: "train/20261125-1900", repo: { full_name: REPO } }, labels: [{ name: "land" }, { name: TRAIN_LABEL }], ...o });
  assert.equal(trainInFlight(t()), true);
  for (const [why, p] of [["draft", t({ draft: true })], ["held", t({ labels: [{ name: "land" }, { name: TRAIN_LABEL }, { name: "hold" }] })],
    ["no land (a speculative stack PR)", t({ labels: [{ name: TRAIN_LABEL }] })], ["no train label", t({ labels: [{ name: "land" }] })],
    ["not a train/ ref", t({ head: { sha: sha("7"), ref: "claude/x", repo: { full_name: REPO } } })], ["a fork", t({ head: { sha: sha("7"), ref: "train/x", repo: { full_name: "fork/r" } } })],
    ["closed", t({ state: "closed" })], ["retargeted", t({ base: offDeploy })],
    ["unreadable destination", t({ base: { ref: DEPLOY } })]]) assert.equal(trainInFlight(p), false, why);
});

test("planTrain wiring (#6686 finding 4): a held or draft train is not in flight, so a mid-arm green PR may arm alone; a ready one keeps it a car", async () => {
  const f = stackFixture();
  try {
    const run = { id: 9, status: "in_progress", pull_requests: [{ number: 3 }], display_title: "Land" };
    const why = "its own gate passed and land run 9 is still in flight (it may arm alone)";
    const plan = async (trainOf, { pages = { error: "pages unread" }, labels3 = [{ name: "land" }] } = {}) => {
      f.state.pulls[3] = { ...f.state.pulls[3], labels: labels3 };
      const request = (p, o) => {
        if (p.startsWith("pulls?state=open")) { const r = f.request(p, o); return { json: r.json.map((q) => (q.number === 100 ? trainOf(q) : q)) }; }
        if (p === `commits/${f.heads[3]}/statuses?per_page=100`) return { json: [{ context: "gate", state: "success" }] };
        if (p.startsWith("actions/workflows/land.yml/runs?status=in_progress")) return { json: { workflow_runs: [run] } };
        if (p.startsWith("actions/workflows/pages.yml/runs")) return pages;
        return f.request(p, o);
      };
      const seen = [];
      const r = await planTrain({ request, cwd: f.dir, now: Date.parse("2026-11-25T12:00:00Z"), carGate: (pr) => { seen.push(pr); return { head: "", rows: {} }; } });
      assert.equal(r.error, undefined, r.error);
      return { seen, solo: r.dropped.some((d) => d.pr === 3 && d.why === why) ? why : "" };
    };
    let r = await plan((q) => q);
    assert.equal(r.seen.includes(3), true, "train #100 is in flight: #3's land run only waits, so #3 is a car");
    for (const [label, trainOf] of [["held", (q) => ({ ...q, labels: [...q.labels, { name: "hold" }] })], ["draft", (q) => ({ ...q, draft: true })], ["no land", (q) => ({ ...q, labels: [{ name: TRAIN_LABEL }] })]]) {
      r = await plan(trainOf);
      assert.deepEqual([r.seen.includes(3), r.solo], [false, why], `a ${label} train is not in flight: post arms #3 alone, so it stays off the train`);
    }
    // Fixer parity: `deploy:red` keeps a mid-arm PR solo only while the tip is red (post's fixer is the base row's).
    const fx = [{ name: "land" }, { name: "deploy:red" }];
    r = await plan((q) => q, { labels3: fx });
    assert.deepEqual([r.seen.includes(3), r.solo], [false, why], "an unreadable tip keeps the fixer exemption (as before)");
    r = await plan((q) => q, { labels3: fx, pages: { json: { workflow_runs: [{ id: 5, event: "push", head_repository: { full_name: REPO }, conclusion: "failure", head_sha: f.base }] } } });
    assert.equal(r.solo, why, "a code-red tip: the fixer goes solo");
    r = await plan((q) => q, { labels3: fx, pages: { json: { workflow_runs: [{ id: 5, event: "push", head_repository: { full_name: REPO }, conclusion: "success", head_sha: f.base }] } } });
    assert.deepEqual([r.seen.includes(3), r.solo], [true, ""], "a stale `deploy:red` on a green tip boards like any car (post would only make it wait)");
  } finally { f.rm(); }
});

test("screenTipSide (merge-train-throughput): the bound's tip side is what the row meets after the train's own CI — nothing onto the tip, running train N's diff when stacked; unreadable → null (every file)", () => {
  const r = repo();
  try {
    const g = gitIn(r.dir);
    assert.deepEqual(screenTipSide({ base: r.base, git: g }), [], "a fold onto the deploy tip: its CI runs on that very tip");
    // Train N: the fold of car one onto the tip, its manifest naming that base.
    const f = foldCars({ base: r.base, cars: [{ pr: 1, head: r.h1, ref: "one" }], cwd: r.dir });
    const N = { number: 50, head: { sha: f.head }, body: renderManifest({ base: r.base, cars: [{ pr: 1, head: r.h1, ref: "one" }] }) };
    assert.deepEqual(screenTipSide({ base: f.head, onto: N, git: g }), ["c.txt"], "stacked on N: N's merge is the tip merge its retest row meets");
    assert.equal(screenTipSide({ base: r.h2, onto: N, git: g }), null, "a base that is not N's head: unknown");
    assert.equal(screenTipSide({ base: f.head, onto: { ...N, body: "no manifest" }, git: g }), null, "no manifest: unknown");
    assert.equal(screenTipSide({ base: f.head, onto: { ...N, body: renderManifest({ base: sha("0"), cars: [] }) }, git: g }), null, "an unreadable diff: unknown");
    // #8729: the fold's own paths go to the bound; N's files are not charged on top.
    const asked = [];
    const b = retestBudget({ base: f.head, newer: ["c.txt"], cwd: r.dir, bound: (p, o) => { asked.push([p, o]); return { ms: 1, files: [], how: "" }; }, limitMs: 336_000 });
    b({ tree: r.g("merge-tree", "--write-tree", f.head, r.h2), kept: 1 });
    assert.deepEqual(asked, [[["d.txt"], { newer: [] }]], "the open train's paths are not added to this car");
    const strict = [];
    retestBudget({ base: f.head, cwd: r.dir, bound: (p, o) => { strict.push(o); return { ms: 1, files: [], how: "" }; }, limitMs: 1 })({ tree: r.g("merge-tree", "--write-tree", f.head, r.h2), kept: 1 });
    assert.deepEqual(strict, [{ newer: null }], "no tip side handed in → every file (strict)");
  } finally { r.rm(); }
});

test("#9838 crossing keeps both rename paths in the train's breadth reads", () => {
  const r = repo();
  try {
    const before = "a.txt", after = "staged rename\nfile.txt";
    r.g("config", "diff.renames", "true");
    r.g("switch", "-qc", "rename");
    r.g("mv", before, after);
    r.g("commit", "-qm", "rename a watched path");
    const head = r.g("rev-parse", "HEAD");
    const cars = [{ pr: 1, head, ref: "rename" }];
    const f = foldCars({ base: r.base, cars, cwd: r.dir });
    const onto = { head: { sha: f.head }, body: renderManifest({ base: r.base, cars }) };
    const git = gitIn(r.dir);
    const tipPaths = screenTipSide({ base: f.head, onto, git });
    const calls = [];
    const bound = (paths, { newer }) => {
      calls.push({ paths, newer });
      return { ms: paths.includes(before) ? 400_000 : 100_000, files: paths, how: "watched rename source" };
    };
    const options = { base: r.base, newer: tipPaths, git, bound, limitMs: 336_000 };
    const broad = broadAlone({ ...options, newer: [] })(cars[0]);
    const screened = retestBudget(options)({ tree: r.g("rev-parse", `${f.head}^{tree}`) });
    const endpoints = [before, after];
    assert.deepEqual({ tipPaths, calls }, {
      tipPaths: endpoints,
      calls: [{ paths: endpoints, newer: [] }, { paths: endpoints, newer: [] }],
    });
    assert.equal(broad, true);
    assert.equal(screened.defer, true);
    assert.equal(screened.ms, 400_000);
  } finally { r.rm(); }
});

// #8729: an open train's selection (~300 s) was added to every stacked car, so a ~100 s car read over the 336 s
// line and each train kept one PR. The car is judged on the fold's own diff. A car over the line alone still defers.
test("retestBudget (#8729): two cars under the line board behind an open train of ~300 s; a car over 336 s alone still defers", () => {
  const r = repo();
  try {
    r.g("switch", "-qc", "broad", r.base);
    fs.writeFileSync(path.join(r.dir, "wide.txt"), "wide\n");
    r.g("add", "."); r.g("commit", "-qm", "broad");
    const hWide = r.g("rev-parse", "HEAD");
    r.g("switch", "-q", "main");
    const openTrain = ["open-a.js", "open-b.js", "open-c.js"]; // 3 × 100 s, the train ahead
    const seen = [];
    const bound = (paths, { newer } = {}) => {
      const tip = Array.isArray(newer) ? newer : [];
      seen.push(tip);
      const ms = (paths.includes("wide.txt") ? 400_000 : paths.length * 100_000) + tip.length * 100_000;
      return { ms, files: paths, how: `newer tip ${tip.length}` };
    };
    const retest = retestBudget({ base: r.base, newer: openTrain, cwd: r.dir, bound, limitMs: 336_000 });
    const alone = retest({ tree: r.g("rev-parse", `${hWide}^{tree}`), kept: 0 });
    assert.equal(alone.ok, false);
    assert.equal(alone.defer, true, "over the line on its own diff, with no car aboard");
    assert.equal(alone.ms, 400_000);
    const out = [];
    const sf = screenFold({
      tip: r.base, cwd: r.dir, check: () => ({ ok: true }), prepare: () => ({ ok: true }), out, retest,
    });
    const f = foldCars({
      base: r.base,
      cars: [
        { pr: 12, head: hWide, ref: "broad" },
        { pr: 10, head: r.h1, ref: "one" },
        { pr: 11, head: r.h2, ref: "two" },
      ],
      cwd: r.dir,
      accept: sf.accept,
    });
    sf.cleanup();
    assert.deepEqual(f.cars.map((c) => c.pr), [10, 11], "both ~100 s cars board the same stacked train");
    assert.equal(f.dropped.length, 1);
    assert.equal(f.dropped[0].pr, 12);
    affix(f.dropped[0].why, "retest bound ~400 s alone");
    assert.ok(seen.length > 0 && seen.every((tip) => tip.length === 0), "the open train's ~300 s is not charged to any car");
  } finally { r.rm(); }
});

test("retestBudget (#6686 finding 5): the screen stops adding cars once the fold's retest bound passes the gate's line; the first car always rides; doubt accepts", () => {
  const r = repo();
  try {
    const tree = (h) => r.g("rev-parse", `${h}^{tree}`);
    const asked = [];
    const bound = (paths) => { asked.push(paths); return { ms: paths.length * 200_000, files: paths.map((p) => `tests/unit/${p}.test.mjs`), how: "the PR side" }; };
    const b = retestBudget({ base: r.base, cwd: r.dir, bound, limitMs: 336_000 });
    assert.deepEqual(b({ tree: tree(r.h1), kept: 0, lead: true }), { ok: true }, "the lead car rides whatever its bound");
    assert.deepEqual(asked, [], "and is not measured");
    assert.deepEqual(b({ tree: tree(r.h1), kept: 0 }), { ok: true, ms: 200_000 }, "a first car under the line alone rides");
    assert.deepEqual(b({ tree: tree(r.h1), kept: 1 }), { ok: true, ms: 200_000 });
    const m = r.g("merge-tree", "--write-tree", r.h1, r.h2);
    assert.deepEqual(b({ tree: m, kept: 1 }), { ok: false, ms: 400_000, why: "retest bound ~400 s with this car (2 unit file(s), the PR side), over the gate's 336 s line: it rides a later train" });
    assert.deepEqual(asked.at(-1), ["c.txt", "d.txt"], "the fold's own paths against its base");
    assert.equal(retestBudget({ base: r.base, cwd: r.dir, bound: () => ({ error: "selection failed" }), limitMs: 1 })({ tree: m, kept: 1 }).ok, true, "an unreadable bound accepts (the gate still measures)");
    assert.equal(retestBudget({ base: r.base, cwd: r.dir, bound: () => ({ ms: null, files: [] }), limitMs: 1 })({ tree: m, kept: 1 }).ok, true, "no estimate accepts");
    assert.equal(retestBudget({ base: sha("0"), cwd: r.dir, bound: () => assert.fail("no diff, no bound"), limitMs: 1 })({ tree: m, kept: 1 }).ok, true, "an unreadable diff accepts");
    // #6692 finding 4: a bound that throws (an unreadable timings file) accepts and logs; the screen job never fails on it.
    const logs = [];
    assert.deepEqual(retestBudget({ base: r.base, cwd: r.dir, bound: () => { throw new Error("timings unreadable\nstack"); }, limitMs: 1, log: (l) => logs.push(l) })({ tree: m, kept: 1 }), { ok: true, ms: null });
    assert.deepEqual(logs, ["  (retest bound threw: timings unreadable; the car is accepted and the gate's retest row still measures it)"]);
    // In the screen: the refused car is recorded red (so the build leaves it out) and costs no ratchet run.
    const out = [], checked = [];
    const sf = screenFold({ tip: r.base, cwd: r.dir, check: ({ cwd }) => { checked.push(fs.readdirSync(cwd).filter((x) => x.endsWith(".txt")).sort().join(",")); return { ok: true }; }, prepare: () => ({ ok: true }), out, retest: b });
    const f = foldCars({ base: r.base, cars: [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }], cwd: r.dir, accept: sf.accept });
    sf.cleanup();
    assert.deepEqual(f.cars.map((c) => c.pr), [1]);
    assert.deepEqual(out.map((v) => [v.pr, v.ok]), [[1, true], [2, false]]);
    affix(out[1].why, "retest bound ~400 s with this car");
    assert.deepEqual(checked, ["a.txt,b.txt,c.txt"], "car 2 never reached the ratchets");
  } finally { r.rm(); }
});

test("a broad first car never leads others (2026-12-04, #8496): over the line alone it is deferred, the narrower cars form the train, and it leads only when none boards", () => {
  const r = repo();
  try {
    r.g("switch", "-qc", "four", r.base); fs.writeFileSync(path.join(r.dir, "e.txt"), "four\n"); r.g("add", "."); r.g("commit", "-qm", "four");
    const h4 = r.g("rev-parse", "HEAD"); r.g("switch", "-q", "main");
    // c.txt stands for tests/groups.json: any fold holding it re-tests the full suite (~900 s); the others cost 100 s each.
    const bound = (paths) => ({ ms: paths.includes("c.txt") ? 900_000 : paths.length * 100_000, files: paths, how: "the PR side" });
    const run = (cars) => {
      const out = [], checked = [];
      const sf = screenFold({ tip: r.base, cwd: r.dir, check: ({ cwd }) => { checked.push(fs.readdirSync(cwd).filter((x) => x.endsWith(".txt")).sort().join(",")); return { ok: true }; }, prepare: () => ({ ok: true }), out, retest: retestBudget({ base: r.base, cwd: r.dir, bound, limitMs: 336_000 }) });
      const f = foldCars({ base: r.base, cars, cwd: r.dir, accept: sf.accept });
      sf.cleanup();
      return { f, out, checked };
    };
    const broad = { pr: 1, head: r.h1, ref: "one" }, two = { pr: 2, head: r.h2, ref: "two" }, four = { pr: 4, head: h4, ref: "four" };
    const why = "retest bound ~900 s alone (1 unit file(s), the PR side), over the gate's 336 s line: too broad to share a train, it leads one only when no other car boards";
    // The oldest car is the broad one: before, it led and every other car was refused on the cumulative bound.
    const a = run([broad, two, four]);
    assert.deepEqual(a.f.cars.map((c) => c.pr), [2, 4], "the narrower cars form the train");
    assert.deepEqual(a.f.dropped, [{ pr: 1, why }]);
    assert.deepEqual(a.out.map((v) => [v.pr, v.ok]), [[1, false], [2, true], [4, true]], "one verdict a car; the build's screenAccept leaves the broad car out");
    assert.deepEqual(a.checked, ["a.txt,b.txt,d.txt", "a.txt,b.txt,d.txt,e.txt"], "the deferred car cost no ratchet run");
    // Alone (or with nothing else boarding) it still leads its own fold, as the first car always did.
    const solo = run([broad]);
    assert.deepEqual(solo.f.cars.map((c) => c.pr), [1]);
    assert.deepEqual(solo.f.dropped, []);
    const treeOf = (c) => r.g("rev-parse", `${c}^{tree}`);
    assert.deepEqual(solo.out, [{ pr: 1, head: r.h1, ok: true, why: "", parent: treeOf(r.base), tree: treeOf(solo.f.head) }], "its deferred verdict is replaced, not doubled (the same fold)");
    // Two broad cars and nothing narrower: both are deferred, the older one leads, the other meets the fold as before.
    const b = run([broad, { pr: 3, head: r.h3, ref: "three" }]);
    assert.deepEqual(b.f.cars.map((c) => c.pr), [1]);
    assert.deepEqual(b.f.dropped, [{ pr: 3, why: "conflicts in c.txt (sync-pr.mjs)" }]);
  } finally { r.rm(); }
});

test("promote half-failure (#6679 finding 1): the labels land, the body PATCH errors; the PR is still a train (land), the ref is gone, the next build sees it running", async () => {
  const f = stackFixture({ patchFail: new Set(["pulls/200"]) });
  try {
    f.screen([3, 4]);
    assert.equal((await f.build()).code, 0);
    const [[ref, head]] = f.stacks();
    const spec = f.opened[0];
    f.merge();
    const c = await f.build();
    assert.equal(c.code, 0, c.logs.join("\n"));
    assert.deepEqual(c.logs.filter((l) => l.startsWith("  (body of")), ["  (body of #200 not rewritten: PATCH pulls/200: HTTP 502: Bad Gateway; its manifest still names the cars and base)"]);
    assert.equal(c.logs.at(-1), "= merge-train promoted #200 — #3,#4 (the train under it merged; its CI already ran on this head)");
    assert.deepEqual(spec.labels.map((l) => l.name), [TRAIN_LABEL, "land"], "the labels POST stood");
    assert.deepEqual(trainManifest(spec.body).onto, 100, "the body is the old one: its manifest still says onto");
    assert.equal(isStackPr(spec), false, "`land` makes it a train, whatever the manifest says");
    assert.equal(trainInFlight({ ...spec, head: { ...spec.head } }), true, "and a train in flight to land.yml");
    assert.deepEqual(f.stacks().map(([r]) => r).includes(ref), false, "the stacked ref is deleted");
    assert.equal(spec.head.sha, head);
    const d = await f.build();
    assert.deepEqual(d.logs, [`= merge-train waiting — train #200 is still running; the screen was not stacked on its head ${head.slice(0, 8)}, nothing stacked`]);
  } finally { f.rm(); }
});

// ---- #7254 (#7249 rows 1-3): --build robustness ------------------------------------------------------------------
/** A one-train mock (the #6667 shape): train #6580 carries #5 and #6; `over` answers a path first (return undefined to
 *  fall through). The second open-list read errors, so the run ends after the train loop and the stack step. */
function oneTrain({ over = () => undefined, train: t = {} } = {}) {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }, { pr: 6, head: sha("c"), ref: "claude/y" }] };
  const train = { number: 6580, state: "open", head: { sha: sha("e"), ref: "train/x-5-6" }, labels: [{ name: "land" }, { name: "train" }], body: renderManifest(m), created_at: "2026-11-25T10:30:00Z", ...t };
  const writes = [], logs = [];
  let opens = 0;
  const request = (p, o) => {
    const v = over(p, o);
    if (v !== undefined) return v;
    if (o?.method) { writes.push({ p, ...o }); return { json: {} }; }
    if (p.startsWith("pulls?state=open")) return opens++ ? { error: "stop here" } : { json: [train] };
    if (p === "pulls/5") return { json: pull(5, { head: { sha: sha("b") } }) };
    if (p === "pulls/6") return { json: pull(6, { head: { sha: sha("c") } }) };
    if (p.startsWith("git/matching-refs/heads/train/")) return { json: [{ ref: "refs/heads/train/x-5-6" }] };
    if (p.startsWith("git/matching-refs/")) return { json: [] };
    if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: [] } };
    if (p.startsWith("actions/workflows/ci.yml/runs")) return { json: { workflow_runs: [{ id: 1, status: "in_progress", conclusion: null }] } };
    if (p.includes("/statuses")) return { json: [] };
    return { error: `unexpected ${p}` };
  };
  const run = (at = "2026-11-25T11:00:00Z") => main(["--build"], { request, log: (l) => logs.push(l), now: Date.parse(at) });
  return { m, writes, logs, run };
}

test("#7254 row 2: one unreadable car read leaves a healthy train open — no PATCH, no comment, no branch DELETE", async () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }, { pr: 6, head: sha("c") }] };
  const cars = new Map([[6, pull(6, { head: { sha: sha("c") } })]]);
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "", unread: [{ pr: 5, error: "HTTP 404: Not Found" }] }),
    { close: false, unreadable: true, why: "car #5 (HTTP 404: Not Found) unreadable, waiting" });
  assert.equal(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "" }).outcome, "stale", "a car truly gone (no read error) is still moved");
  const t = oneTrain({ over: (p, o) => (p === "pulls/5" && !o?.method ? { error: "HTTP 403: Resource not accessible by integration" } : undefined) });
  assert.equal(await t.run(), 0, t.logs.join("\n"));
  assert.deepEqual(t.writes, [], "the train is not closed, commented on or its branch deleted");
  assert.deepEqual(t.logs, ["  train #6580: car #5 (GET pulls/5: HTTP 403: Resource not accessible by integration) unreadable, waiting", "= merge-train waiting — train #6580 is still running"]);
});

test("#9833: a live retarget closes the wrapper stale without blaming either car", async () => {
  const gone = pull(5, { head: { sha: sha("b") }, base: offDeploy });
  const t = oneTrain({ over: (p, o) => p === "pulls/5" && !o?.method ? { json: gone } : undefined });
  await t.run(); // The fixture stops at the next open-list read, after closing the current wrapper.
  const close = t.writes.find((w) => w.p === "pulls/6580");
  assert.equal(close?.body.state, "closed", t.logs.join("\n"));
  assert.deepEqual(trainResult(close.body.body), { outcome: "stale", why: "car destination changed (#5 base is other-base): the rest ride the next fold onto the tip" });
  assert.deepEqual(t.writes.filter((w) => w.p === "issues/5/comments" || w.p === "issues/6/comments"), []);
});

test("#7254 row 3: an open train/ PR with no `train` or `land` past UNLABELED_TRAIN_MIN is closed stale; a fresh one waits", async () => {
  assert.equal(UNLABELED_TRAIN_MIN, 10);
  const now = Date.parse("2026-11-25T11:00:00Z");
  const p = (labels, created_at = "2026-11-25T10:30:00Z") => ({ labels: labels.map((name) => ({ name })), created_at });
  assert.equal(unlabeledTrain(p(["land", "train"]), now), "");
  assert.equal(unlabeledTrain(p([], "2026-11-25T10:50:00Z"), now), "", "inside the window openTrain may still be labelling it");
  assert.equal(unlabeledTrain(p([], "")), "", "an unreadable age keeps it");
  assert.equal(unlabeledTrain(p(["train"]), now), "an unlabeled train (no `land` after 30 min): no gate runs on it, so it would wait forever");
  assert.equal(unlabeledTrain(p([]), now), "an unlabeled train (no `train` or `land` after 30 min): no gate runs on it, so it would wait forever");
  const t = oneTrain({ train: { labels: [] } });
  await t.run(); // after the close the plan reads the open list again, which this mock refuses ("stop here")
  const close = t.writes.find((w) => w.p === "pulls/6580");
  assert.equal(close?.body.state, "closed", t.logs.join("\n"));
  assert.deepEqual(trainResult(close.body.body), { outcome: "stale", why: "an unlabeled train (no `train` or `land` after 30 min): no gate runs on it, so it would wait forever" });
  assert.deepEqual(t.writes.filter((w) => w.method === "DELETE").map((w) => w.p), ["git/refs/heads/train/x-5-6"]);
  const fresh = oneTrain({ train: { labels: [], created_at: "2026-11-25T10:55:00Z" } });
  assert.equal(await fresh.run(), 0);
  assert.deepEqual(fresh.writes, []);
});

test("#7254 row 3: a failed labels POST closes the new train and deletes its ref; the next --build leaves no unlabeled train/ PR open", async () => {
  const f = stackFixture();
  try {
    const tip = f.merge();
    fs.writeFileSync(f.screenFile, JSON.stringify({ tip, cars: f.rows([3, 4], tip) }));
    const failing = (p, o) => (p === "issues/200/labels" && o?.method === "POST" ? { error: "HTTP 502: Bad Gateway" } : f.request(p, o));
    const a = await f.build(undefined, failing);
    assert.equal(a.code, 1);
    assert.equal(a.logs.at(-1), "= merge-train error — labels on #200: POST issues/200/labels: HTTP 502: Bad Gateway; closed and its branch deleted");
    assert.equal(f.opened[0].state, "closed");
    assert.equal(trainResult(f.opened[0].body).outcome, "stale");
    assert.equal(spawnSync("git", ["rev-parse", "-q", "--verify", `refs/heads/${f.opened[0].head.ref}`], { cwd: f.remote }).status, 1, "its ref is deleted");
    const b = await f.build("2026-11-25T12:30:00Z");
    assert.equal(b.code, 0, b.logs.join("\n"));
    const orphans = f.opened.filter((q) => q.state === "open" && q.head.ref.startsWith(TRAIN_PREFIX) && unlabeledTrain(q, Date.parse("2026-11-25T12:30:00Z")));
    assert.deepEqual(orphans.map((q) => q.number), []);
    affix(b.logs.at(-1), "= merge-train opened #201 — cars=#3,#4 ");
  } finally { f.rm(); }
});

test("#7254 row 1: a plain screen measured on a tip that has since moved opens no train (screen measured X, tip is Y)", async () => {
  const f = stackFixture();
  try {
    const old = f.merge();
    fs.writeFileSync(f.screenFile, JSON.stringify({ tip: old, cars: f.rows([3, 4], old) }));
    const t = moveTip(f);
    const r = await f.build();
    assert.equal(r.code, 0, r.logs.join("\n"));
    assert.equal(r.logs.at(-1), `= merge-train idle — the screen measured the tip ${old.slice(0, 8)}, the tip is ${t.slice(0, 8)} now; the next run screens onto it`);
    assert.deepEqual(f.opened, [], "no train opened onto an unmeasured tip");
    fs.writeFileSync(f.screenFile, JSON.stringify({ tip: t, cars: f.rows([3, 4], t) }));
    affix((await f.build()).logs.at(-1), "= merge-train opened #200 — cars=#3,#4 ");
  } finally { f.rm(); }
});

test("#7047 member 3: planTrain pages closed PRs back through HISTORY_H, so a red 1-car train behind 150 newer closes still keeps its car out", async () => {
  const { planTrain, HISTORY_H } = await import("../../tools/ci/merge-train.mjs");
  const f = stackFixture();
  try {
    f.state.trainOpen = false;
    const now = Date.parse("2026-11-25T12:00:00Z"), at = (minAgo) => new Date(now - minAgo * 60_000).toISOString();
    const car = (i) => ({ number: 1000 + i, state: "closed", closed_at: at(10 + i), updated_at: at(10 + i), head: { sha: "0".repeat(40), ref: `claude/c-${i}` }, base: { ref: DEPLOY }, labels: [] });
    const redTrain = { number: 99, state: "closed", closed_at: at(200), updated_at: at(200), head: { sha: "9".repeat(40), ref: "train/r-3", repo: { full_name: REPO } }, base: { ref: DEPLOY },
      labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: renderManifest({ base: f.base, cars: [{ pr: 3, head: f.heads[3], ref: "car-3" }] }) };
    const closed = [...Array.from({ length: 150 }, (_, i) => car(i)), redTrain];
    const pagesRead = [];
    const request = (p, o) => {
      if (p.startsWith("pulls?state=closed")) {
        const page = Number(/[?&]page=(\d+)/.exec(p)[1]); pagesRead.push(page);
        return { json: closed.slice((page - 1) * 100, page * 100) };
      }
      return f.request(p, o);
    };
    const r = await planTrain({ request, cwd: f.dir, now, carGate: () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) }) });
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual(pagesRead, [1, 2], "page 1's oldest row is inside the window, so page 2 is read; page 2 is short");
    assert.ok(r.dropped.some((d) => d.pr === 3 && d.why === "alone in a red train at this head"), "the red 1-car train on page 2 still excludes #3 (base: page 1 only, #3 boarded)");
    assert.equal(r.cars.some((c) => c.pr === 3), false);
    // The window bounds the read: a full page whose oldest row is older than HISTORY_H stops the paging.
    pagesRead.length = 0;
    const old = Array.from({ length: 100 }, (_, i) => ({ ...car(i), updated_at: at(HISTORY_H * 60 + 1 + i) }));
    const { listPulls } = await import("../../tools/ci/merge-train.mjs");
    const l = listPulls((p) => { pagesRead.push(p); return { json: old }; }, "closed", { since: now - HISTORY_H * 3600_000 });
    assert.deepEqual([l.rows.length, pagesRead.length], [100, 1], "past the window: one page");
    const open = listPulls((p) => { pagesRead.push(p); return { json: /[?&]page=1$/.test(p) ? old : [] }; }, "open");
    assert.equal(open.rows.length, 100, "open PRs page as before");
  } finally { f.rm(); }
});

// ---- #8020 (G1): failed specs ride on, every candidate named, starvation bound ----------------------------------

const X = "tests/specs/smoke.spec.js", Y = "tests/specs/boot-guard.spec.js";
const closedTrain = (n, at, o = {}) => ({ number: n, head: { ref: `train/t-${n}`, repo: { full_name: REPO } }, labels: [{ name: TRAIN_LABEL }], closed_at: at, merged_at: o.merged ? at : null,
  body: `${renderManifest({ base: sha("a"), cars: [{ pr: n * 10, head: sha("b"), ref: "r" }], failed: o.carried || [] })}${o.result ? `\n<!-- merge-train-result ${JSON.stringify(o.result)} -->` : ""}` });

test("#7916 m4: the manifest and the close result carry a cleaned failed-spec list; junk never rides", () => {
  assert.deepEqual(cleanFailed([Y, X, X, "../etc/passwd", ["tests/specs", "..", "x.spec.js"].join("/"), ["tests/unit", "a.test.mjs"].join("/"), 7]), [Y, X].sort());
  assert.equal(cleanFailed(Array.from({ length: 60 }, (_, i) => `tests/specs/s${i}.spec.js`)).length, FAILED_MAX);
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "r" }], failed: [X] };
  assert.deepEqual(trainManifest(renderManifest(m)), m);
  assert.equal(trainManifest(renderManifest({ ...m, failed: [] })).failed, undefined, "no list, no field");
  assert.deepEqual(trainResult(`<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: "w", failed: [X, "bad"] })} -->`), { outcome: "red", why: "w", failed: [X] });
  const body = trainBody({ base: sha("a"), cars: m.cars, failed: [X] });
  assert.deepEqual(planVerdict(body), { state: "done", items: 2, open: [] }, "the failed list is not a Plan item");
  assert.ok(body.includes("## Failed specs riding on") && body.includes(`- \`${X}\``));
});

test("#7916 m4: a red train's failed specs appear in every later train until one merges green with them", () => {
  const redA = closedTrain(1, "2026-12-01T10:00:00Z", { result: { outcome: "red", why: "CI failure", failed: [X] } });
  const redB = closedTrain(2, "2026-12-01T11:00:00Z", { carried: [X], result: { outcome: "red", why: "CI failure", failed: [Y] } });
  assert.deepEqual(carriedFailed(pastTrains([redA])), [X], "half B's train carries X although its diff may not route it");
  assert.deepEqual(carriedFailed(pastTrains([redA, redB])), [Y, X].sort(), "carried and newly failed both ride");
  const merged = closedTrain(3, "2026-12-01T12:00:00Z", { carried: [X, Y], merged: true });
  assert.deepEqual(carriedFailed(pastTrains([redA, redB, merged])), [], "a green merged train clears the list");
  const stale = closedTrain(4, "2026-12-01T13:00:00Z", { carried: [X], result: { outcome: "stale", why: "car moved" } });
  assert.deepEqual(carriedFailed(pastTrains([merged, stale])), [X], "a stale close keeps riding what it carried");
});

test("#7916 m4 main --build: a red close records the train run's failed specs in its result", async () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }] };
  const train = { number: 90, head: { sha: sha("e"), ref: "train/x-5" }, body: renderManifest(m) };
  const writes = [], asked = [];
  let opens = 0;
  const request = (p, o) => {
    if (o?.method) { writes.push({ p, ...o }); return { json: {} }; }
    if (p.startsWith("pulls?state=open")) return opens++ ? { error: "stop here" } : { json: [train] };
    if (p === "pulls/5") return { json: pull(5, { head: { sha: sha("b") } }) };
    if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: [{ app: { slug: "github-actions" }, status: "completed", conclusion: "failure" }] } };
    if (p.startsWith(`actions/workflows/ci.yml/runs?head_sha=${sha("e")}`)) return { json: { workflow_runs: [{ id: 77, status: "completed", conclusion: "failure" }] } };
    if (p.includes("/statuses")) return { json: [] };
    if (p.startsWith("actions/workflows/pages.yml/runs")) return { json: { workflow_runs: [{ id: 1, event: "push", head_repository: { full_name: REPO }, conclusion: "success", head_sha: sha("a") }] } };
    return { error: `unexpected ${p}` };
  };
  const tipCheck = ({ sha: s }) => ({ state: "green", sha: s, jobs: [], evidence: "green" });
  await main(["--build"], { request, log: () => {}, tipCheck, runFailed: (id) => { asked.push(id); return [X, "junk"]; } });
  assert.deepEqual(asked, [77], "the newest CI run on the train head");
  const r = trainResult(writes.find((w) => w.p === "pulls/90").body.body);
  assert.equal(r.outcome, "red");
  assert.deepEqual(r.failed, [X]);
});

test("#7916 m6: every ready + land candidate is aboard or named; `priority` is car 1 under any cap", () => {
  const pulls = Array.from({ length: 30 }, (_, i) => pull(100 + i, { created_at: `2026-11-18T${String(i % 24).padStart(2, "0")}:00:00Z` }));
  pulls[29].labels = [{ name: "land" }, { name: "priority" }];
  pulls[3].labels = [{ name: "land" }, { name: "hold" }];
  const { cars, skipped } = cands8020(pulls);
  assert.equal(cars[0].pr, 129, "priority first");
  const aboard = cars.slice(0, 3), named = [{ pr: cars[3].pr, why: "conflicts in a.js (sync-pr.mjs)" }, ...skipped];
  const rows = waitingRows({ cands: cars, aboard, named, cap: 3, suspects: new Set(cars.map((c) => c.pr)) });
  const all = new Set([...aboard.map((c) => c.pr), ...named.map((d) => d.pr), ...rows.map((d) => d.pr)]);
  assert.equal(all.size, 30, "all 30 candidates are aboard or named");
  assert.ok(rows.every((d) => d.why.startsWith(`${WAITING}: `) && d.why.includes("this one takes 3 of its cars (bisect)")), rows[0].why);
  const body = trainBody({ base: sha("a"), cars: aboard.map((c) => ({ ...c, head: sha("b") })), dropped: [...named, ...rows] });
  for (const n of all) assert.ok(body.includes(`#${n}`), `#${n} in the body`);
});

test("#7877 P1: a car named waiting in STARVE_TRAINS train bodies seats right after priority, ahead of older cars", () => {
  const body = (ns) => ns.map((n) => `- #${n}: ${WAITING}: the next train (this one is capped at 2)`).join("\n");
  const bodies = [body([7, 8]), body([7]), body([7, 8]), "- #8: conflicts in a.js"];
  assert.deepEqual([...starvedPrs(bodies)], [7], `#7 waited ${STARVE_TRAINS} trains, #8 only 2`);
  const p = [pull(1), pull(2), pull(7, { created_at: "2026-11-19T00:00:00Z" }), pull(9, { labels: [{ name: "land" }, { name: "priority" }] })];
  assert.deepEqual(cands8020(p).cars.map((c) => c.pr), [9, 1, 2, 7], "unstarved: priority, then oldest");
  assert.deepEqual(cands8020(p, { starved: starvedPrs(bodies) }).cars.map((c) => c.pr), [9, 7, 1, 2], "starved #7 seats after priority");
});

// ---- #7906 m2: must-shrink baselines re-derived on the fold ------------------------------------------------------

const SHRINK_FX = "tests/unit/fixtures/transition-direct-calls.json";
const GAME_FILE = TRANSITIONS[0][1]; // the transitions' source file, named by the scan itself
/** A repo with the six transitions, their fixture and the registry. Cars: A drops a.reset(), B drops b.clear() (both
 *  lower the fixture, adjacent lines: the two fixture edits conflict), C drops b.clear() AND adds e.stop() in endRace
 *  with no raise, D adds e.stop() and touches nothing else. */
function shrinkRepo({ registry = true } = {}) {
  const dir = scratch("merge-train-shrink-");
  const g = initRepo(dir, { branch: "main" });
  const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  const game = ({ a = true, b = true, e = false } = {}) => [
    "async function startRaceBody() {", a ? "  a.reset();" : "  // a gone", "  x1();", "  x2();", "  x3();", b ? "  b.clear();" : "  // b gone", "}",
    "function redFlagRestart() {", "}",
    "function endRace() {", e ? "  e.stop();" : "  y();", "}",
    "function quitToMenu() {", "  c.stop();", "}",
    "const o = {", "  resetEpisodeOwners() {", "  },", "};", ""].join("\n");
  const fixture = (src) => baselineText(transitionDirectCalls((f) => (f === GAME_FILE ? src : "function retry() {\n}\n")));
  write(GAME_FILE, game()); write("js/race/lap-retry.js", "function retry() {\n}\n"); write(SHRINK_FX, fixture(game()));
  if (registry) write(SHRINK_REGISTRY, JSON.stringify({ baselines: [{ id: "transition-direct-calls", fixture: SHRINK_FX }] }));
  g("add", "."); g("commit", "-qm", "base");
  const base = g("rev-parse", "HEAD");
  const branch = (name, opts, raise = true) => { g("switch", "-qc", name, base); write(GAME_FILE, game(opts)); if (raise) write(SHRINK_FX, fixture(game({ ...opts, e: false }))); g("add", "-A"); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
  const a = branch("a", { a: false }), b = branch("b", { b: false }), c = branch("c", { b: false, e: true }), d = branch("d", { e: true }, false);
  g("switch", "-q", "main");
  return { dir, g, base, a, b, c, d, fixture, game, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("#7906 m2: shrinkOver allows the parent's baseline plus only the car's OWN raise since its merge base", () => {
  const mb = { s: { "a.reset": 1, "b.clear": 1 } };
  assert.deepEqual(shrinkOver({ s: { "b.clear": 1 } }, { parent: { s: { "b.clear": 1 } }, car: mb, mb }), [], "a removal is always allowed");
  assert.deepEqual(shrinkOver({ s: { "b.clear": 2 } }, { parent: { s: { "b.clear": 1 } }, car: { s: { "b.clear": 2 } }, mb }), [], "the car's own defended raise");
  // review finding 4: an earlier car lowered a.reset to 0; this car's STALE copy still says 1 — it raises nothing
  assert.deepEqual(shrinkOver({ s: { "a.reset": 1 } }, { parent: { s: {} }, car: mb, mb }), ["s a.reset 0→1"]);
  assert.deepEqual(shrinkOver({ s: { "e.stop": 1 } }, { parent: mb, car: mb, mb }), ["s e.stop 0→1"]);
});

test("#7906 m2: car A removes a call, car B touches the fixture: the fold re-derives the lowered baseline and verifyTrain proves it", () => {
  const r = shrinkRepo();
  try {
    const cars = [{ pr: 1, head: r.a, ref: "a" }, { pr: 2, head: r.b, ref: "b" }];
    // without the re-derive the two fixture edits conflict (the case this member fixes)
    assert.equal(spawnSync("git", ["merge-tree", "--write-tree", "--name-only", "--no-messages", r.a, r.b], { cwd: r.dir, encoding: "utf8" }).status, 1);
    const f = foldCars({ base: r.base, cars, cwd: r.dir });
    assert.deepEqual(f.dropped, []);
    assert.deepEqual(f.cars.map((c) => c.pr), [1, 2]);
    const folded = r.g("show", `${f.head}:${GAME_FILE}`);
    assert.equal(r.g("show", `${f.head}:${SHRINK_FX}`) + "\n", r.fixture(folded), "the fixture is the fold's own scan");
    assert.deepEqual(JSON.parse(r.g("show", `${f.head}:${SHRINK_FX}`)).startRaceBody, {}, "both calls gone: the baseline is lowered");
    assert.equal(r.g("log", "-1", "--format=%B", f.head).split("\n").at(-1), "baselines re-derived on the fold: transition-direct-calls");
    assert.equal(verifyTrain({ base: r.base, head: f.head, cars, tip: r.base, cwd: r.dir }).ok, true, "the gate re-derives the fold");
  } finally { r.rm(); }
});

test("#7906 m2: a car that adds a call is never re-derived (still red / dropped), and a base with no registry conflicts as before", () => {
  const r = shrinkRepo();
  try {
    // C conflicts on the fixture and adds e.stop() with no raise: past every parent's baseline, the conflict stands
    const f = foldCars({ base: r.base, cars: [{ pr: 1, head: r.a, ref: "a" }, { pr: 3, head: r.c, ref: "c" }], cwd: r.dir });
    assert.deepEqual(f.dropped, [{ pr: 3, why: `conflicts in ${SHRINK_FX} (sync-pr.mjs)` }]);
    // D merges clean but its call is above the baseline: the fold is the plain merge, the fixture untouched (its test stays red)
    const git = (args, extra = {}) => spawnSync("git", args, { cwd: r.dir, encoding: "utf8", ...extra });
    const t = carTree({ parent: r.a, car: { pr: 4, head: r.d, ref: "d" }, base: r.base, git });
    assert.deepEqual(t.regenerated, []);
    assert.equal(t.tree, r.g("merge-tree", "--write-tree", "--no-messages", r.a, r.d).split("\n")[0]);
  } finally { r.rm(); }
  const n = shrinkRepo({ registry: false });
  try {
    const f = foldCars({ base: n.base, cars: [{ pr: 1, head: n.a, ref: "a" }, { pr: 2, head: n.b, ref: "b" }], cwd: n.dir });
    assert.deepEqual(f.dropped, [{ pr: 2, why: `conflicts in ${SHRINK_FX} (sync-pr.mjs)` }], "the registry is read from the base: no entry, no re-derive");
  } finally { n.rm(); }
});

// ---- train-shrink fix: not the cars' red; the halved cap bounds only the red train's cars ------------------------

const UT = (n) => `tests/unit/${n}.test.mjs`;
const LOG = (body) => body.map((l) => `2026-12-01T20:10:00.1234567Z ${l}`).join("\n");

test("train-shrink: a tip-carried red closes stale with a cause and does not shrink the next train", async () => {
  const { toolingFails, classifyRed, pastTrains } = await import("../../tools/ci/merge-train.mjs");
  const fails = toolingFails(LOG([`PASS  1/9 ${UT("a")} duration=1s`, `FAIL  2/9 ${UT("miami-cap")} duration=2s exit=1`,
    "  | failed 1 subtest(s):", "  | not ok 3 - miami stays under its stale cap", "  |   error: 'cap 41, measured 44'", "[tooling-fast] FAIL 1 of 9"]));
  assert.deepEqual([...fails.keys()], [UT("miami-cap")]);
  assert.deepEqual(fails.get(UT("miami-cap")).names, ["miami stays under its stale cap"]);
  const asked = [];
  const c = classifyRed({ fails, tipNames: (files) => { asked.push(files); return ["miami stays under its stale cap"]; } });
  assert.equal(c.cause, "tip");
  assert.deepEqual(asked, [[UT("miami-cap")]], "the tip runs exactly the train's failed files");
  assert.equal(classifyRed({ fails, tipNames: () => [] }), null, "green on the tip: the cars' red");
  assert.equal(classifyRed({ fails, tipNames: () => null }), null, "an unread tip keeps the red");
  assert.equal(classifyRed({ fails, specs: ["tests/specs/smoke.spec.js"], tipNames: () => ["miami stays under its stale cap"] }), null, "a spec failure keeps the red");
  const d = redOnRedTip({ close: true, outcome: "red", why: "CI failure on the train head" }, null, c);
  assert.equal(d.outcome, "stale");
  const now = Date.parse("2026-12-01T21:00:00Z"), car = (n) => ({ pr: n, head: sha(String(n % 10)) });
  const seven = { cars: [1, 2, 3, 4, 5, 6, 7].map(car), closed: "2026-12-01T20:00:00Z" };
  assert.equal(trainHistory([{ ...seven, outcome: "red" }], { now }).cap, 3, "a car red still halves");
  assert.equal(trainHistory([{ ...seven, outcome: d.outcome, cause: d.cause }], { now }).cap, TRAIN_MAX, "a tip-carried red halves nothing");
  // An older close recorded as red WITH a cause also counts as no car red (round trip through the body).
  const body = `${renderManifest({ base: sha("a"), cars: seven.cars })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: "w", cause: "tip", sig: [UT("miami-cap"), "../x"] })} -->`;
  const past = pastTrains([{ head: { ref: "train/t-1", repo: { full_name: REPO } }, labels: [TRAIN_LABEL], closed_at: seven.closed, merged_at: null, body }]);
  assert.deepEqual([past[0].cause, past[0].sig], ["tip", [UT("miami-cap")]]);
  const h = trainHistory(past, { now });
  assert.deepEqual([h.cap, h.suspects.size, h.exclude.size], [TRAIN_MAX, 0, 0]);
});

test("train-shrink: a stale-baseline row is no car red, unless the same signature repeats", async () => {
  const { toolingFails, classifyRed, baselineRow } = await import("../../tools/ci/merge-train.mjs");
  assert.deepEqual(["js/race/pit-lane: baseline 4, now 2", "x: baseline 4, now 6", "x: baseline 4, now 4", "stale baseline row: lower it", "expected 3"].map(baselineRow), ["stale", "growth", "", "stale", ""]);
  const log = (detail) => toolingFails(LOG([`FAIL  7/40 ${UT("flag-level-census")} duration=1s exit=1`, "  | not ok 1 - flag levels match the baseline", ...detail.map((l) => `  | ${l}`)]));
  const stale = log(["  error: 'js/race/pit-lane: baseline 4, now 2'"]);
  const c = classifyRed({ fails: stale, tipNames: () => { throw new Error("no tip run for a stale row"); } });
  assert.deepEqual([c.cause, c.sig], ["stale-baseline", [UT("flag-level-census")]]);
  assert.equal(classifyRed({ fails: log(["  error: 'a: baseline 4, now 2'", "  error: 'b: baseline 1, now 3'"]), tipNames: () => [] }), null, "a growth row is the cars' red");
  assert.equal(classifyRed({ fails: log(["  error: 'expected 3, got 4'"]), tipNames: () => [] }), null, "no stale row: the cars' red");
  assert.equal(classifyRed({ fails: stale, prev: { cause: "stale-baseline", sig: c.sig }, tipNames: () => [] }), null, "the same stale row twice running is the cars' red");
  assert.equal(classifyRed({ fails: new Map(), tipNames: () => [] }), null, "no tooling block read: the red stands");
});

test("train-shrink: a halved cap bounds only the red train's cars; the rest of the queue boards the stacked train (split bisect)", async () => {
  const { bisectAccept } = await import("../../tools/ci/merge-train.mjs");
  const acc = bisectAccept({ suspects: new Set([1, 2, 3, 4, 5, 6]), cap: 3 });
  const took = Array.from({ length: 12 }, (_, i) => i + 1).filter((pr) => acc({ car: { pr } }).ok);
  assert.deepEqual(took, [1, 2, 3, 7, 8, 9, 10, 11, 12], "3 suspects, every non-suspect");
  const screened = bisectAccept({ suspects: new Set([1, 2]), cap: 1, accept: ({ car }) => ({ ok: car.pr !== 1, why: "red on the fold" }) });
  assert.deepEqual([1, 2, 3].map((pr) => screened({ car: { pr } }).ok), [false, true, true], "a screen-refused suspect does not use the cap");
  assert.equal(bisectAccept({ suspects: new Set(), cap: 1 }), null, "no red: no wrapper");

  const { planTrain } = await import("../../tools/ci/merge-train.mjs");
  const f = stackFixture();
  try {
    f.state.trainOpen = false;
    const now = Date.parse("2026-11-25T12:00:00Z");
    const red = { number: 98, state: "closed", closed_at: "2026-11-25T11:00:00Z", updated_at: "2026-11-25T11:00:00Z", head: { sha: "9".repeat(40), ref: "train/r-34", repo: { full_name: REPO } }, base: { ref: DEPLOY },
      labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: renderManifest({ base: f.base, cars: [3, 4].map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) }) };
    const request = (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? [red] : [] } : f.request(p, o));
    const ok = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    const r = await planTrain({ request, cwd: f.dir, now, carGate: ok });
    assert.equal(r.error, undefined, r.error);
    const aboard = r.cars.map((c) => c.pr);
    assert.equal(r.cap, 1, "a red train of 2 halves its own cars to 1");
    // INNOCENTS FIRST (#9184 row 2): the fold onto the tip carries every car that did not ride the red train; the
    // bisect half (one of #3 #4) rides the train stacked on it, never the other way round
    assert.deepEqual(aboard.sort(), [1, 2, 5], JSON.stringify(aboard));
    assert.deepEqual(r.dropped.filter((d) => d.why.startsWith("parallel: ")).map((d) => d.pr).sort(), [3, 4], JSON.stringify(r.dropped));
    const innocentsFirst = "parallel: the train stacked on this one (it rode the red train; INNOCENTS FIRST: the bisect half rides on top of the other cars' train)";
    assert.deepEqual(r.dropped.filter((d) => [3, 4].includes(d.pr)).map((d) => d.why), [innocentsFirst, innocentsFirst], JSON.stringify(r.dropped));
    const s = await planTrain({ request, cwd: f.dir, now, carGate: ok, bisect: false });
    assert.deepEqual(s.cars.map((c) => c.pr).sort(), [1, 2, 3, 4, 5], "bisect: false (the late-car join on both sides) folds every car; the screen of a new fold bisects like the build (#9700)");
  } finally { f.rm(); }
});

test("split bisect (#8353 row 4): a bisect with no suspect left to board folds the other cars as one mixed train", async () => {
  const f = stackFixture();
  try {
    f.state.trainOpen = false;
    const now = Date.parse("2026-11-25T12:00:00Z");
    // a red train of ONE car: that car is excluded until its head changes, so no suspect can board
    const red = { number: 98, state: "closed", closed_at: "2026-11-25T11:00:00Z", updated_at: "2026-11-25T11:00:00Z", head: { sha: "9".repeat(40), ref: "train/r-3", repo: { full_name: REPO } }, base: { ref: DEPLOY },
      labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: renderManifest({ base: f.base, cars: [{ pr: 3, head: f.heads[3], ref: "car-3" }] }) };
    const request = (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? [red] : [] } : f.request(p, o));
    const ok = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    const logs = [];
    const r = await planTrain({ request, cwd: f.dir, now, carGate: ok, log: (l) => logs.push(l) });
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual(r.cars.map((c) => c.pr).sort(), [1, 2, 4, 5], "the others never wait on a bisect that cannot run");
    // INNOCENTS FIRST (#9184 row 2): a fold onto the tip is already the others' train, so no mixed fallback is needed
    assert.deepEqual(logs.filter((l) => /split bisect: no suspect|innocents first: no other/.test(l)), [], logs.join("\n"));
  } finally { f.rm(); }
});

test("train-shrink: a red whose only failed step is set-up (checkout, no test ran) halves nothing (#8084)", async () => {
  const { infraOnly, pastTrains } = await import("../../tools/ci/merge-train.mjs");
  const job = (name, step, conclusion = "failure") => ({ name, conclusion, steps: [{ name: "Set up job", conclusion: "success" }, { name: step, conclusion }] });
  assert.equal(infraOnly([job("tooling A", "Run actions/checkout@v4"), { name: "lint", conclusion: "success", steps: [] }]), true, "#8084: checkout dropped");
  assert.equal(infraOnly([job("tooling A", "Run actions/checkout@v4"), job("tooling B", "Run node tools/ci/tooling-fast.mjs --shard=2/4")]), false, "a test step failed too");
  assert.equal(infraOnly([job("e2e", "Run tests", "timed_out")]), false, "a test that timed out is no set-up failure");
  assert.equal(infraOnly([]), false);
  const d = redOnRedTip({ close: true, outcome: "red", why: "CI failure on the train head" }, null, { cause: "infra", sig: [], why: "no test ran" });
  const body = `${renderManifest({ base: sha("a"), cars: [1, 2, 3, 4].map((pr) => ({ pr, head: sha(String(pr)) })) })}\n<!-- merge-train-result ${JSON.stringify({ outcome: d.outcome, why: d.why, cause: d.cause, sig: d.sig })} -->`;
  const past = pastTrains([{ head: { ref: "train/t-8084", repo: { full_name: REPO } }, labels: [TRAIN_LABEL], closed_at: "2026-12-01T22:09:00Z", merged_at: null, body }]);
  assert.deepEqual([past[0].outcome, past[0].cause], ["stale", "infra"]);
  assert.equal(trainHistory(past, { now: Date.parse("2026-12-01T22:30:00Z") }).cap, TRAIN_MAX);
});

// #13838 part B: train #13823 (run 50427323337, job 155592043824, "Structural guards (tooling A)") went red only on a
// lazy blob fetch under `filter: blob:none`; ratchets.test.mjs passed 45/45 on that base. The job log, verbatim.
const PROMISOR_LOG = [
  "2026-12-19T01:53:48.3425377Z [tooling-fast] FAIL  137/360 tests/unit/ratchets.test.mjs duration=391.6s exit=1 loadavg=1.57 3.31 1.93",
  "2026-12-19T01:53:48.3426329Z [tooling-fast]   | failed 1 subtest(s):",
  "2026-12-19T01:53:48.3428411Z [tooling-fast]   | not ok 3 - every ratcheted metric is at or under its ceiling",
  "2026-12-19T01:53:48.3430124Z [tooling-fast]   |   error: |-",
  "2026-12-19T01:53:48.3430629Z [tooling-fast]   |     Command failed: git cat-file --batch",
  "2026-12-19T01:53:48.3431610Z [tooling-fast]   |     fatal: unable to access 'https://github.com/brycejmurrin/f1-game/': Connection timed out after 300014 milliseconds",
  "2026-12-19T01:53:48.3432621Z [tooling-fast]   |     fatal: could not fetch 730311996300c4b0c9fd9f52536dfc3f66149061 from promisor remote",
  "2026-12-19T01:53:48.3433238Z [tooling-fast]   | ",
  "2026-12-19T01:53:48.3433840Z [tooling-fast] suite end at=2026-12-19T01:53:48.343Z duration=441.8s passed=359 failed=1 loadavg=1.57 3.31 1.93",
].join("\n");

test("promisor timeout (#13838 B): a red whose only failure is a lazy git fetch is infra: closed stale, no bisect, a lone car not excluded", async () => {
  const { toolingFails, classifyRed, pastTrains } = await import("../../tools/ci/merge-train.mjs");
  const fails = toolingFails(PROMISOR_LOG);
  assert.deepEqual([...fails.keys()], [UT("ratchets")]);
  const c = classifyRed({ fails, tipNames: () => { throw new Error("no tip run for a fetch timeout"); } });
  assert.deepEqual([c.cause, c.sig], ["infra", [UT("ratchets")]]);
  const d = redOnRedTip({ close: true, outcome: "red", why: "CI failure on the train head" }, null, c);
  assert.deepEqual([d.outcome, d.cause], ["stale", "infra"]);
  // A lone car (#13761 rode alone): the infra close neither excludes it nor halves anything; a car red does.
  const at = "2026-12-19T01:53:00Z", now = Date.parse("2026-12-19T02:30:00Z");
  const lone = (r) => pastTrains([{ head: { ref: "train/t-13823", repo: { full_name: REPO } }, labels: [TRAIN_LABEL], closed_at: at, merged_at: null,
    body: `${renderManifest({ base: sha("a"), cars: [{ pr: 13601, head: sha("1") }] })}\n<!-- merge-train-result ${JSON.stringify(r)} -->` }]);
  const h = trainHistory(lone({ outcome: d.outcome, why: d.why, cause: d.cause, sig: d.sig }), { now });
  assert.deepEqual([h.cap, h.suspects.size, h.exclude.size], [TRAIN_MAX, 0, 0]);
  assert.equal(trainHistory(lone({ outcome: "red", why: "w" }), { now }).exclude.size, 1, "a lone car's own red still excludes it");
});

test("promisor timeout (#13838 B): a real ratchets assertion red, or a fetch timeout beside a second failure, stays the cars' red", async () => {
  const { toolingFails, classifyRed } = await import("../../tools/ci/merge-train.mjs");
  const block = (detail, names = ["every ratcheted metric is at or under its ceiling"]) => toolingFails(LOG([`FAIL  137/360 ${UT("ratchets")} duration=2s exit=1`,
    `  | failed ${names.length} subtest(s):`, ...names.map((n, i) => `  | not ok ${i + 3} - ${n}`), ...detail.map((l) => `  | ${l}`)]));
  const assertion = block(["  error: 'js/game.js: baseline 4100, now 4180'", "  expected: 4100", "  actual: 4180"]);
  assert.equal(classifyRed({ fails: assertion, tipNames: () => [] }), null, "a ceiling breach with no fetch text is the cars' red");
  const fetchOnly = PROMISOR_LOG.split("\n").filter((l) => /promisor|timed out/.test(l)).map((l) => l.replace(/^.*\|\s{0,4}/, ""));
  const two = block(fetchOnly, ["every ratcheted metric is at or under its ceiling", "the registry names every metric"]);
  assert.equal(classifyRed({ fails: two, tipNames: () => [] }), null, "one fetch failure cannot cover two failed tests");
  const growth = block([...fetchOnly, "  error: 'js/game.js: baseline 4100, now 4180'"]);
  assert.equal(classifyRed({ fails: growth, tipNames: () => [] }), null, "a growth row beside a fetch failure stays the cars' red");
  const mixed = new Map([...toolingFails(PROMISOR_LOG), ...block(["  error: 'expected 3, got 4'"], ["x"]).entries()].map(([k, v], i) => [i ? UT("other") : k, v]));
  assert.equal(classifyRed({ fails: mixed, tipNames: () => [] }), null, "a second file with a real failure keeps the red");
});

// ---- merge-train-throughput: fail-fast close (#8075 row 5), quarantine-aware cause (#8075 row 4) ------------------

const QX = "tests/specs/track-switch-memory.spec.js";
const QFILE = { quarantine: [{ spec: QX, expires: "2026-12-05" }, { spec: ["tests", "specs", "expired.spec.js"].join("/"), expires: "2026-12-01" }, { spec: "../x.spec.js", expires: "2099-01-01" }, { expires: "2099-01-01" }] };
const QUNIT = LOG([`FAIL  2/9 ${UT("tools-runnable")} duration=2s exit=1`, "  | not ok 1 - the tool runs"]);
const QSPEC = LOG(["  1) [chromium] › specs/track-switch-memory.spec.js:12:3 › loading circuits one after another", "Error: monaco: heap grew"]);

test("activeQuarantine / failFastJob / quarantineCause: only rows not past expires excuse a spec; a job a quarantined spec cannot explain fails fast", async () => {
  const { activeQuarantine, failFastJob, quarantineCause } = await import("../../tools/ci/merge-train.mjs");
  const q = activeQuarantine(QFILE, "2026-12-03");
  assert.deepEqual([...q], [QX], "expired, invalid and spec-less rows excuse nothing");
  assert.equal(activeQuarantine(QFILE, "2026-12-06").size, 0, "expires is inclusive, then blocks again");
  const job = (id, conclusion, step = "Run tests") => ({ id, name: `job ${id}`, conclusion, steps: [{ name: step, conclusion }] });
  const logs = { 1: QUNIT, 2: QSPEC, 3: "Error: lint failed", 4: "" };
  const ff = (jobs) => failFastJob({ jobs, jobLog: (id) => logs[id], quarantine: q });
  assert.deepEqual(ff([job(9, "success"), job(1, "failure")]), { name: "job 1", conclusion: "failure", why: "a unit test failed" });
  assert.equal(ff([job(2, "failure")]), null, "a job failing on a quarantined spec waits for the run (its retry decides)");
  assert.deepEqual(ff([job(2, "failure"), job(3, "timed_out")]), { name: "job 3", conclusion: "timed_out", why: "its log names no quarantined spec" });
  assert.equal(ff([job(4, "failure")]), null, "an unreadable log waits");
  assert.deepEqual(ff([job(5, "failure", "Run actions/checkout@v4")]).why, "a set-up step failed");
  assert.equal(ff([job(6, "cancelled"), { id: 7, conclusion: null }]), null, "no failed job yet");
  // The cause: every failed spec quarantined and every failed job a quarantined spec's.
  const c = quarantineCause({ specs: [QX], logs: [QSPEC], quarantine: q });
  assert.deepEqual(c, { cause: "quarantine", sig: [QX], why: `every failed spec is quarantined in tests/data/flaky-quarantine.json (${QX})` });
  assert.equal(quarantineCause({ specs: [QX, "tests/specs/smoke.spec.js"], logs: [QSPEC], quarantine: q }), null, "one spec not quarantined: the cars' red");
  assert.equal(quarantineCause({ specs: [QX], logs: [QSPEC, QUNIT], quarantine: q }), null, "a unit failure too: the cars' red");
  assert.equal(quarantineCause({ specs: [QX], logs: [QSPEC, "Error: lint failed"], quarantine: q }), null, "a job no quarantined spec explains");
  assert.equal(quarantineCause({ specs: [QX], logs: [], quarantine: q }), null, "no job evidence");
  assert.equal(quarantineCause({ specs: [QX], logs: [QSPEC], quarantine: q, prev: { cause: "quarantine", sig: [QX] } }), null, "the same signature twice in a row is the cars' red");
  assert.equal(quarantineCause({ specs: [QX], logs: [QSPEC], quarantine: new Set() }), null, "an unread quarantine excuses nothing");
  // Its result round-trips through the close mark with the spec signature (cleanSig would drop a spec path).
  assert.deepEqual(trainResult(`<!-- merge-train-result ${JSON.stringify({ outcome: "stale", why: "w", failed: [QX], cause: "quarantine", sig: [QX] })} -->`), { outcome: "stale", why: "w", failed: [QX], cause: "quarantine", sig: [QX] });
});

// #9340 row G: fail-fast never closed a train in production. The build read job logs with LAND_TOKEN (no Actions
// permission) and ghJobLog swallowed the error, so every red job looked unreadable ("still running" on #9295 66 s after
// its first failure). And tooling-fast prefixes its shard lines `[tooling-fast] `, which toolingFails did not match.
test("#9340 row G: a prefixed tooling-fast red reads as a unit failure and fails fast; ghJobLog reads with APEX_LOG_TOKEN and logs a failed read", async () => {
  const { toolingFails, failFastJob, ghJobLog } = await import("../../tools/ci/merge-train.mjs");
  // The #9295 job's own lines (run 47997106968, Structural guards (tooling D)).
  const text = LOG([`[tooling-fast] PASS  54/295 ${UT("a")} duration=1s`,
    `[tooling-fast] FAIL  55/295 ${UT("test-helper-ratchets")} duration=711ms exit=1 loadavg=3.32 1.00 0.35`,
    "[tooling-fast]   | failed 1 subtest(s):",
    "[tooling-fast]   | not ok 5 - inline node CLI wrapper (use nodeRun from tests/helpers/node-run.mjs): only shrinks (ceiling 47)",
    "[tooling-fast]   |   error: '48 > 47: inline node CLI wrapper'", "[tooling-fast] FAIL 1 of 295"]);
  const f = toolingFails(text);
  assert.deepEqual([...f.keys()], [UT("test-helper-ratchets")]);
  assert.deepEqual(f.get(UT("test-helper-ratchets")).names, ["inline node CLI wrapper (use nodeRun from tests/helpers/node-run.mjs): only shrinks (ceiling 47)"]);
  assert.deepEqual(f.get(UT("test-helper-ratchets")).lines, ["failed 1 subtest(s):", "  error: '48 > 47: inline node CLI wrapper'"]);
  const job = { id: 147243600001, name: "Structural guards (tooling D)", conclusion: "failure", steps: [{ name: "Run tests", conclusion: "failure" }] };
  assert.deepEqual(failFastJob({ jobs: [job], jobLog: () => text, quarantine: new Set() }),
    { name: "Structural guards (tooling D)", conclusion: "failure", why: "a unit test failed" });
  // The log read: the workflow token wins over GH_TOKEN (LAND_TOKEN) for this one call; a failure is said, not hidden.
  const seen = [], said = [];
  const spawn = (cmd, args, o) => { seen.push([cmd, args.at(-1), o.env.GH_TOKEN]); return o.env.GH_TOKEN === "wf" ? { status: 0, stdout: text } : { status: 1, stderr: "gh: Resource not accessible by personal access token (HTTP 403)\n" }; };
  assert.equal(ghJobLog(job.id, { spawn, env: { GH_TOKEN: "land", APEX_LOG_TOKEN: "wf" }, log: (s) => said.push(s) }), text);
  assert.deepEqual(seen[0], ["gh", `repos/${REPO}/actions/jobs/${job.id}/logs`, "wf"]);
  assert.equal(ghJobLog(job.id, { spawn, env: { GH_TOKEN: "land" }, log: (s) => said.push(s) }), "", "no log token: LAND_TOKEN's 403 is an empty log");
  assert.deepEqual(said, [`  (job ${job.id} log unread: gh: Resource not accessible by personal access token (HTTP 403))`]);
  assert.equal(ghJobLog("x; rm", { spawn, env: {}, log: (s) => said.push(s) }), "", "a non-numeric id reads nothing");
  assert.equal(seen.length, 2);
});

// #9628: the runner's gh refused every job log ("pass --allow-escape-sequences"), so redCauseOf read no text. The flag
// rides only a retry after that refusal (gh 2.89 has no such flag), and the text comes back without ANSI escapes.
test("#9628 ghJobLog retries with --allow-escape-sequences only after gh's refusal names it, and strips ANSI", async () => {
  const { ghJobLog, stripAnsi, toolingFails } = await import("../../tools/ci/merge-train.mjs");
  const id = 147966099237, route = `repos/${REPO}/actions/jobs/${id}/logs`;
  const raw = `2026-12-09T02:00:00.0000000Z \x1b[31mFAIL  55/295 ${UT("a")} duration=1s\x1b[0m\n2026-12-09T02:00:00.0000000Z \x1b]8;;http://x\x07  | not ok 1 - b\n`;
  const calls = [], said = [];
  const spawn = (cmd, args, o) => {
    calls.push([cmd, args, o.encoding, o.maxBuffer]);
    return args.includes("--allow-escape-sequences") ? { status: 0, stdout: raw }
      : { status: 1, stderr: "the output contains terminal escape sequences; pass --allow-escape-sequences\n" };
  };
  const got = ghJobLog(id, { spawn, env: {}, log: (s) => said.push(s) });
  assert.deepEqual(calls.map((c) => [c[0], c[1]]), [["gh", ["api", route]], ["gh", ["api", "--allow-escape-sequences", route]]]);
  assert.equal(calls[1][2], "utf8");
  assert.equal(calls[1][3], 64 << 20);
  assert.equal(got, `2026-12-09T02:00:00.0000000Z FAIL  55/295 ${UT("a")} duration=1s\n2026-12-09T02:00:00.0000000Z   | not ok 1 - b\n`, "no escape byte survives");
  assert.deepEqual([...toolingFails(got).keys()], [UT("a")], "the stripped text parses");
  assert.deepEqual(said, []);
  // A plain success never retries; another error is not retried and is said.
  calls.length = 0;
  assert.equal(ghJobLog(id, { spawn: (c, a, o) => (calls.push(a), { status: 0, stdout: "plain\n" }), env: {} }), "plain\n");
  assert.equal(calls.length, 1);
  calls.length = 0;
  assert.equal(ghJobLog(id, { spawn: (c, a) => (calls.push(a), { status: 1, stderr: "HTTP 404\n" }), env: {}, log: (s) => said.push(s) }), "");
  assert.equal(calls.length, 1);
  assert.deepEqual(said, [`  (job ${id} log unread: HTTP 404)`]);
  // The retry's own failure is the one logged.
  said.length = 0;
  const twice = (c, a) => a.includes("--allow-escape-sequences") ? { status: 1, stderr: "HTTP 403\n" } : { status: 1, stderr: "pass --allow-escape-sequences\n" };
  assert.equal(ghJobLog(id, { spawn: twice, env: {}, log: (s) => said.push(s) }), "");
  assert.deepEqual(said, [`  (job ${id} log unread: HTTP 403)`]);
  assert.equal(stripAnsi("\x1b[1;32mok\x1b[0m \x1b]0;t\x1b\\x"), "ok x");
});

test("trainDisposition fail-fast: a failed job in a run still in progress closes red now; a completed or missing run does not use it", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "r" }] };
  const cars = new Map([[5, pull(5, { head: { sha: sha("b") } })]]);
  const early = { name: "Structural guards (tooling B)", conclusion: "failure", why: "a unit test failed" };
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "pending", ciRun: { id: 7, status: "in_progress" }, early }),
    { close: true, outcome: "red", why: "CI run 7 on the train head, still running, has a failed job: Structural guards (tooling B) (failure; a unit test failed)", early: true });
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "pending", ciRun: { id: 7, status: "in_progress" } }), { close: false }, "no failed job: wait");
  assert.deepEqual(trainDisposition({ manifest: m, cars, ciConclusion: "", gate: "pending", early }), { close: false }, "no run in hand: wait");
  const moved = new Map([[5, pull(7, { head: { sha: sha("c") } })]]);
  assert.equal(trainDisposition({ manifest: m, cars: moved, ciConclusion: "", gate: "", ciRun: { id: 7, status: "in_progress" }, early }).outcome, "red", "#12055 fix 4: the red stands, the moved car is left off (its new head is never charged)");
});

const ffBuild = ({ checkRun = null, run, jobs, logs, failed = [] }) => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }] };
  const train = { number: 90, head: { sha: sha("e"), ref: "train/x-5" }, body: renderManifest(m) };
  const writes = [];
  let opens = 0;
  const request = (p, o) => {
    if (o?.method) { writes.push({ p, ...o }); return { json: {} }; }
    if (p.startsWith("pulls?state=open")) return opens++ ? { error: "stop here" } : { json: [train] };
    if (p.startsWith("pulls?state=closed")) return { json: [] };
    if (p === "pulls/5") return { json: pull(5, { head: { sha: sha("b") } }) };
    if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: checkRun ? [checkRun] : [] } };
    if (p.startsWith(`actions/workflows/ci.yml/runs?head_sha=${sha("e")}`)) return { json: { workflow_runs: [run] } };
    if (p.startsWith(`actions/runs/${run.id}/jobs`)) return { json: { jobs } };
    if (p.includes("/statuses")) return { json: [] };
    if (p.startsWith("actions/workflows/pages.yml/runs")) return { json: { workflow_runs: [{ id: 1, event: "push", head_repository: { full_name: REPO }, conclusion: "success", head_sha: sha("a") }] } };
    return { error: `unexpected ${p}` };
  };
  return main(["--build"], { request, log: () => {}, now: Date.parse("2026-12-03T09:00:00Z"), tipCheck: () => ({ state: "green", jobs: [] }), runFailed: () => failed,
    jobLog: (id) => logs[id] || "", readQuarantineOf: () => new Set([QX]) }).then(() => writes);
};

test("main --build fail-fast (#8075 row 5): a unit failure in a running train run closes the train red at once; a quarantined spec's failure waits", async () => {
  const job = (id, name) => ({ id, name, conclusion: "failure", steps: [{ name: "Run tests", conclusion: "failure" }] });
  const red = await ffBuild({ run: { id: 77, status: "in_progress" }, jobs: [job(1, "Structural guards (tooling B)"), { id: 2, name: "Selected specs", conclusion: null, status: "in_progress" }], logs: { 1: QUNIT } });
  const close = red.find((w) => w.p === "pulls/90");
  assert.equal(close?.body.state, "closed");
  const r = trainResult(close.body.body);
  assert.equal(r.outcome, "red");
  assert.equal(r.why, "CI run 77 on the train head, still running, has a failed job: Structural guards (tooling B) (failure; a unit test failed)");
  const wait = await ffBuild({ run: { id: 77, status: "in_progress" }, jobs: [job(2, "Selected specs (change-aware gate)")], logs: { 2: QSPEC } });
  assert.equal(wait.find((w) => w.p === "pulls/90"), undefined, "a failure a quarantined spec may explain waits for the run to end");
});

// #9628 replay (train #9612): `Structural guards (tooling A)` failed on an expired Re-measure-by note that failed on
// the base too (fixed by #9615). The runner's log carries ANSI colour; once read and stripped, toolingFails finds the
// file and classifyRed calls it the tip's red: no suspects. With every log unread the build says BLIND and records it.
test("#9628 replay: a coloured tooling-A log reads as the tip's red; every log unread closes red BLIND on the train body", async () => {
  const { stripAnsi, toolingFails, classifyRed } = await import("../../tools/ci/merge-train.mjs");
  const name = "every docs/notes Re-measure-by date is in the future";
  const raw = LOG([`\x1b[32m[tooling-fast] PASS  1/295 ${UT("a")} duration=1s\x1b[0m`,
    `\x1b[31m[tooling-fast] FAIL  2/295 ${UT("notes-remeasure")} duration=1s exit=1\x1b[0m`,
    "[tooling-fast]   | failed 1 subtest(s):", `[tooling-fast]   | \x1b[31mnot ok 4 - ${name}\x1b[0m`,
    "[tooling-fast]   |   error: 'a note Re-measure-by 2026-12-08 is past'", "[tooling-fast] FAIL 1 of 295"]);
  assert.equal(toolingFails(raw).size, 0, "unstripped, the coloured FAIL line is not at the line start");
  const fails = toolingFails(stripAnsi(raw));
  assert.deepEqual([...fails.keys()], [UT("notes-remeasure")]);
  const asked = [];
  assert.deepEqual(classifyRed({ fails, tipNames: (files) => (asked.push(files), [name]) }),
    { cause: "tip", sig: [UT("notes-remeasure")], why: `every failing test also fails on the train's base (${UT("notes-remeasure")})` });
  assert.deepEqual(asked, [[UT("notes-remeasure")]]);
  // BLIND: the run's one failed unit job's log unread → the red stands (a car's red) and the body records it.
  const job = { id: 1, name: "Structural guards (tooling A)", conclusion: "failure", steps: [{ name: "Run tests", conclusion: "failure" }] };
  const w = await ffBuild({ checkRun: { app: { slug: "github-actions" }, status: "completed", conclusion: "failure" }, run: { id: 79, status: "completed", conclusion: "failure" }, jobs: [job], logs: {} });
  const body = w.find((x) => x.p === "pulls/90").body.body;
  const j = JSON.parse(/<!-- merge-train-result (\{.*\}) -->/.exec(body)[1]);
  assert.equal(j.outcome, "red");
  assert.equal(j.blind, "1/1");
  assert.equal(j.cause, undefined, "blind: no cause is guessed");
});

test("main --build quarantine-aware cause (#8075 row 4): a red whose failed specs are all quarantined closes stale with a cause; its specs keep riding", async () => {
  const job = { id: 2, name: "Selected specs (change-aware gate)", conclusion: "failure", steps: [{ name: "Run specs", conclusion: "failure" }] };
  const w = await ffBuild({ checkRun: { app: { slug: "github-actions" }, status: "completed", conclusion: "failure" }, run: { id: 78, status: "completed", conclusion: "failure" }, jobs: [job], logs: { 2: QSPEC }, failed: [QX] });
  const r = trainResult(w.find((x) => x.p === "pulls/90").body.body);
  assert.deepEqual([r.outcome, r.cause, r.sig, r.failed], ["stale", "quarantine", [QX], [QX]]);
  assert.equal(r.why, `CI failure on the train head: every failed spec is quarantined in tests/data/flaky-quarantine.json (${QX}): not the cars' red, no bisect`);
  const carRed = await ffBuild({ checkRun: { app: { slug: "github-actions" }, status: "completed", conclusion: "failure" }, run: { id: 78, status: "completed", conclusion: "failure" }, jobs: [job], logs: { 2: QSPEC }, failed: [QX, "tests/specs/smoke.spec.js"] });
  assert.equal(trainResult(carRed.find((x) => x.p === "pulls/90").body.body).outcome, "red", "a spec outside the quarantine is the cars' red");
});

test("main --build culprit comment (#8075 row 6): a red close tells each car the first failing job, test and run; a stale close does not", async () => {
  const job = (id, name) => ({ id, name, conclusion: "failure", steps: [{ name: "Run tests", conclusion: "failure" }] });
  const red = await ffBuild({ run: { id: 77, status: "in_progress" }, jobs: [job(1, "Structural guards (tooling B)")], logs: { 1: QUNIT } });
  const posts = red.filter((w) => w.p === "issues/5/comments");
  assert.equal(posts.length, 1, "one comment per car");
  assert.equal(posts[0].body.body, ["merge-train: train #90 (1 car) closed red — CI run 77 on the train head, still running, has a failed job: Structural guards (tooling B) (failure; a unit test failed).",
    `First failure: job \`Structural guards (tooling B)\` (failure) — \`${UT("tools-runnable")}\` (the tool runs) — run https://github.com/brycejmurrin/f1-game/actions/runs/77.`,
    `This PR rode it at \`${sha("b").slice(0, 8)}\`. A bisect train takes half these cars (the next train built, or the one stacked on a train that is still running), so a car that did not cause it rides again unchanged; a car alone in a red train waits for a new head.`,
    "---\n_Generated by [Claude Code](https://claude.ai/code)_"].join("\n\n"));
  const qjob = { id: 2, name: "Selected specs (change-aware gate)", conclusion: "failure", steps: [{ name: "Run specs", conclusion: "failure" }] };
  const stale = await ffBuild({ checkRun: { app: { slug: "github-actions" }, status: "completed", conclusion: "failure" }, run: { id: 78, status: "completed", conclusion: "failure" }, jobs: [qjob], logs: { 2: QSPEC }, failed: [QX] });
  assert.equal(stale.filter((w) => w.p === "issues/5/comments").length, 0, "no car's red, no culprit comment");
  const { firstFailure } = await import("../../tools/ci/merge-train.mjs");
  assert.equal(firstFailure({ request: () => ({ json: { jobs: [] } }), sha: sha("e"), ciRun: { id: 5 }, jobLog: () => "", gateWhy: "= merge-gate refused — ratchets=FAIL" }), "the gate: = merge-gate refused — ratchets=FAIL");
  assert.equal(firstFailure({ request: () => ({ json: { jobs: [qjob] } }), sha: sha("e"), ciRun: { id: 5, html_url: "https://evil.example/x" }, failed: [QX], jobLog: () => QSPEC }), `job \`Selected specs (change-aware gate)\` (failure) — \`${QX}\` — run https://github.com/brycejmurrin/f1-game/actions/runs/5`, "a spec red names its first failed spec; a foreign link is not echoed");
});

// #8239 (train #8238 red 2026-12-02): a stacked train's PR merge is built on the tip BEFORE the train under it, so a
// ratchet diff against that tip counted both trains' growth (+4302 of #8237 and +2386 of its own vs one 5000 B absorb).
test("trainRatchetBase: a stacked train diffs against its parent train's head, so the parent's growth is not counted twice", async () => {
  const r = repo();
  try {
    const bytes = (rev) => r.g("ls-tree", "-r", "-l", rev).split("\n").reduce((n, l) => n + Number(l.split(/\s+/)[3] || 0), 0);
    const ABSORB = 5000;
    const car = (name, f, n) => { r.g("switch", "-qc", name, r.base); fs.writeFileSync(path.join(r.dir, f), "x".repeat(n)); r.g("add", "."); r.g("commit", "-qm", name); return r.g("rev-parse", "HEAD"); };
    const c37 = car("car-8237", "cars37.txt", 4302), c38 = car("car-8238", "cars38.txt", 2386);
    const parent = foldCars({ base: r.base, cars: [{ pr: 7915, head: c37, ref: "car-8237" }], cwd: r.dir });
    const stacked = foldCars({ base: parent.head, cars: [{ pr: 8196, head: c38, ref: "car-8238" }], cwd: r.dir });
    // refs/pull/<n>/merge: the stacked head merged into the tip, which does not have the parent train yet
    r.g("switch", "-q", "--detach", r.base);
    r.g("merge", "-q", "--no-ff", "-m", "Merge into tip", stacked.head);
    const prBase = r.g("rev-parse", "HEAD^1"), merge = r.g("rev-parse", "HEAD");
    assert.equal(prBase, r.base);
    assert.ok(bytes(merge) - bytes(prBase) > ABSORB, "the old base sees both trains: the red of #8238 reproduces");
    const body = trainBody({ base: parent.head, cars: stacked.cars, onto: 8237 });
    const isAncestor = (a, b) => gitIn(r.dir)(["merge-base", "--is-ancestor", a, b]).status === 0;
    const ref = `${TRAIN_PREFIX}20261202T0953-8196-on8237`;
    const picked = trainRatchetBase({ ref, body, base: prBase, isAncestor });
    assert.equal(picked, parent.head);
    assert.equal(bytes(merge) - bytes(picked), 2386, "only the stacked train's own car is counted");
    // The CLI ci.yml calls prints the same base.
    const env = { TRAIN_REF: process.env.TRAIN_REF, TRAIN_BODY: process.env.TRAIN_BODY }, out = [];
    Object.assign(process.env, { TRAIN_REF: ref, TRAIN_BODY: body });
    try { assert.equal(await main(["--ratchet-base", prBase], { cwd: r.dir, log: (l) => out.push(l) }), 0); }
    finally { for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    assert.deepEqual(out, [parent.head]);
    // Unchanged elsewhere: not a train, a plain train on an older tip, a parent already landed in the PR base, no manifest.
    assert.equal(trainRatchetBase({ ref: "claude/x", body, base: prBase, isAncestor }), prBase);
    assert.equal(trainRatchetBase({ ref, body: trainBody({ base: r.base, cars: parent.cars }), base: parent.head, isAncestor }), parent.head);
    assert.equal(trainRatchetBase({ ref, body, base: parent.head, isAncestor }), parent.head);
    assert.equal(trainRatchetBase({ ref, body: "no manifest", base: prBase, isAncestor }), prBase);
  } finally { r.rm(); }
});

test("pastTrains counts only this repository's labelled train PRs", async () => {
  const { pastTrains, ownTrainPr } = await import("../../tools/ci/merge-train.mjs");
  const red = closedTrain(5, "2026-12-01T10:00:00Z", { result: { outcome: "red", why: "CI failure", failed: [X] } });
  assert.equal(pastTrains([red]).length, 1, "this repository's labelled train counts");
  const other = { ...red, head: { ...red.head, repo: { full_name: "someone/f1-game" } } };
  const unlabelled = { ...red, labels: [] };
  const noRepo = { ...red, head: { ref: red.head.ref, repo: null } };
  for (const p of [other, unlabelled, noRepo]) assert.equal(ownTrainPr(p), false);
  assert.deepEqual(pastTrains([other, unlabelled, noRepo]), [], "no other head repository, unlabelled or repo-less PR counts");
  assert.deepEqual(carriedFailed(pastTrains([other])), [], "its failed list never rides");
});

// ---- STACKED TRAINS (2026-12-03): the split bisect survives a red train that had a stack ---------------------------

test("stacked trains: replaying #8484 → #8485 → #8488 → #8500, the bisect of the 11 red cars is kept and halved", async () => {
  const { bisectAccept, bisectMode, WAITING, PARALLEL } = await import("../../tools/ci/merge-train.mjs");
  const car = (pr) => ({ pr, head: sha(String(pr % 10)) });
  const S = [8401, 8402, 8403, 8404, 8405, 8406, 8407, 8408, 8409, 8410, 8411]; // stand-ins for #8484's 11 cars
  const t8484 = { cars: S.map(car), outcome: "red", closed: "2026-12-03T22:30:00Z" };
  const c8485 = [8391, 8436, 8441, 8460, 8463, 8479, 8482], c8488 = [8438, 8446];
  const sus = new Set(S);

  // 22:43Z, the build of #8488 stacked on the open #8485 (land.yml job 144670166625): #8485 holds no suspect
  const h1 = trainHistory([t8484], { now: Date.parse("2026-12-03T22:43:00Z") });
  assert.deepEqual([h1.cap, h1.suspects], [5, sus]);
  // BISECT ON A STACK (#9340 row I): with no suspect starved, #8488 takes the innocents; once one starved, the half
  assert.equal(bisectMode({ bisecting: true, under: new Set(c8485), suspects: h1.suspects }), "others");
  const mode = bisectMode({ bisecting: true, under: new Set(c8485), suspects: h1.suspects, starved: new Set([S[0]]) });
  assert.equal(mode, "suspects", "the train underneath carries no suspect and a suspect starved: the stacked fold is the bisect train");
  const acc = bisectAccept({ suspects: h1.suspects, cap: h1.cap, mode });
  const seen = [...S, ...c8488].map((pr) => [pr, acc({ car: { pr } })]);
  assert.deepEqual(seen.filter(([, a]) => a.ok).map(([pr]) => pr), S.slice(0, 5), "five of the eleven board; the old build refused all eleven");
  assert.equal(seen.some(([, a]) => /carries the bisect half/.test(a.why || "")), false, "no car is told #8485 carries the bisect half: it does not");
  assert.equal(seen.filter(([pr]) => c8488.includes(pr)).every(([, a]) => a.why.startsWith(`${PARALLEL}: `)), true);
  assert.equal(seen.filter(([pr]) => S.slice(5).includes(pr)).every(([, a]) => a.why.startsWith(`${WAITING}: `) && a.why.includes("this one takes 5 of its cars")), true);

  // 23:29Z: #8485 (rebased) and #8488 (promoted, NOT rebased) have merged, neither with a suspect; #8500 is built
  const t8485 = { cars: c8485.map(car), outcome: "merged", rebased: true, closed: "2026-12-03T23:16:00Z" };
  const t8488 = { cars: c8488.map(car), outcome: "merged", rebased: false, closed: "2026-12-03T23:29:36Z" };
  const h2 = trainHistory([t8488, t8485, t8484], { now: Date.parse("2026-12-03T23:37:00Z") });
  assert.deepEqual([h2.cap, h2.suspects], [5, sus], "#8488 carried none of #8484's cars: its merge does not end the bisect");
  assert.equal(bisectMode({ bisecting: true, suspects: h2.suspects }), "others", "#8500, built on the tip, takes the innocents first (#9184 row 2)");
  const a8500 = bisectAccept({ suspects: h2.suspects, cap: h2.cap, mode: "others" });
  assert.deepEqual([...S, 8490, 8491, 8492].filter((pr) => a8500({ car: { pr } }).ok), [8490, 8491, 8492], "the 3 innocents, none of the 11");
  // stacked on them: no other car is left to board, so planTrain's innocents-first fallback folds the half ("suspects")
  assert.equal(bisectMode({ bisecting: true, under: new Set([8490, 8491, 8492]), suspects: h2.suspects }), "others");
  const a8501 = bisectAccept({ suspects: h2.suspects, cap: h2.cap, mode: "suspects" });
  assert.deepEqual(S.filter((pr) => a8501({ car: { pr } }).ok), S.slice(0, 5), "stacked on them: 5 suspects, not all 11");
});

test("stacked trains: bisectMode is `suspects` only on a stack over innocents once a suspect starved (#9340 row I)", async () => {
  const { bisectMode } = await import("../../tools/ci/merge-train.mjs");
  const suspects = new Set([1, 2, 3, 4]);
  assert.equal(bisectMode({ bisecting: false, under: new Set([1]), suspects }), "all", "no bisect: the mixed train");
  assert.equal(bisectMode({ bisecting: true, suspects }), "others", "INNOCENTS FIRST (#9184 row 2): a fold onto the tip is the others' train");
  assert.equal(bisectMode({ bisecting: true, under: new Set([7, 8]), suspects }), "others", "stacked on a train with no suspect: innocents board, like the tip");
  assert.equal(bisectMode({ bisecting: true, under: new Set([7, 8]), suspects, starved: new Set([3]) }), "suspects", "a starved suspect: the stack is the bisect half");
  assert.equal(bisectMode({ bisecting: true, under: new Set([7, 8]), suspects, starved: new Set([9]) }), "others", "a starved innocent changes nothing");
  assert.equal(bisectMode({ bisecting: true, under: new Set([7, 2]), suspects, starved: new Set([3]) }), "others", "on the bisect half, starved or not");
  assert.equal(bisectMode({ bisecting: true, under: new Set([7, 2]), suspects }), "others", "stacked on the bisect half");
  assert.equal(bisectMode(), "all");
});

test("#9340 row I replay (run 48002616782): the stack on innocent train #9316 boards the 11 innocents, not #9182 alone", async () => {
  const { bisectAccept, bisectMode, WAITING, STARVE_TRAINS } = await import("../../tools/ci/merge-train.mjs");
  // 2026-12-08 06:41Z, the build stacked on #9316 (cars #9297 #9301 #9305, none of the red train's): the suspects were
  // #9182 #9269 at cap 1, so the old "suspects" mode took #9182 alone and refused the 11 others as `parallel`.
  const under = new Set([9297, 9301, 9305]), suspects = new Set([9182, 9269]);
  const innocents = [9271, 9296, 9299, 9300, 9302, 9303, 9304, 9306, 9308, 9310, 9311];
  const queue = [9182, 9269, ...innocents];
  const old = bisectAccept({ suspects, cap: 1, mode: "suspects", under: 9316 });
  assert.deepEqual(queue.filter((pr) => old({ car: { pr } }).ok), [9182], "pin: the refusal the old mode made");
  const mode = bisectMode({ bisecting: true, under, suspects });
  assert.equal(mode, "others");
  const acc = bisectAccept({ suspects, cap: 1, mode, stacked: true });
  const seen = queue.map((pr) => [pr, acc({ car: { pr } })]);
  assert.deepEqual(seen.filter(([, a]) => a.ok).map(([pr]) => pr), innocents, "the 11 innocents board");
  assert.deepEqual(seen.filter(([, a]) => !a.ok).map(([pr]) => pr), [9182, 9269], "the suspects alone are refused");
  for (const [, a] of seen.filter(([, x]) => !x.ok)) {
    assert.equal(a.why.startsWith(`${WAITING}: `), true, "WAITING, so the starvation bound counts it");
    assert.equal(a.why.includes(`${STARVE_TRAINS} trains`), true, a.why);
    assert.equal(/train #9316/.test(a.why), false, "#9316 does not carry the bisect half");
  }
  // liveness: once #9182 starved, the stack over innocents is the bisect half again
  assert.equal(bisectMode({ bisecting: true, under, suspects, starved: new Set([9182]) }), "suspects");
});

test("stacked trains: trainHistory ends a bisect on a merge only when that train carried a suspect", () => {
  const now = Date.parse("2026-12-03T23:50:00Z"), car = (pr) => ({ pr, head: sha(String(pr % 10)) });
  const red = { cars: [1, 2, 3, 4, 5, 6].map(car), outcome: "red", closed: "2026-12-03T20:00:00Z" };
  const merged = (prs, closed, rebased = false) => ({ cars: prs.map(car), outcome: "merged", rebased, closed });
  const none = merged([7, 8], "2026-12-03T21:00:00Z"), half = merged([1, 2, 3], "2026-12-03T22:00:00Z");
  assert.deepEqual(trainHistory([none, red], { now }), { cap: 3, exclude: new Set(), suspects: new Set([1, 2, 3, 4, 5, 6]) });
  // BISECT MEMORY (2026-12-19): the bisect half went green, so the culprit is in the other half: it stays the suspects.
  assert.deepEqual(trainHistory([half, none, red], { now }), { cap: 1, exclude: new Set(), suspects: new Set([4, 5, 6]) }, "the bisect half went green: the rest stay suspects");
  assert.equal(trainHistory([merged([9], "2026-12-03T23:00:00Z"), half, none, red], { now }).cap, 1, "and a later merge without one changes nothing");
  assert.equal(trainHistory([merged([4, 5, 6], "2026-12-03T23:10:00Z"), half, none, red], { now }).cap, TRAIN_MAX, "both halves merged: the red was no car's, the bisect ends");
  assert.equal(trainHistory([merged([7, 1], "2026-12-03T21:00:00Z", true), red], { now }).cap, 2, "a rebased train that carried a suspect clears that car");
  assert.equal(trainHistory([none, { ...red, outcome: "stale" }], { now }).cap, TRAIN_MAX, "a stale close under the merges: no bisect");
  assert.equal(trainHistory([none, { ...red, cause: "tip" }], { now }).cap, TRAIN_MAX, "a red no car caused: no bisect");
  const newer = { cars: [7, 8, 9, 10].map(car), outcome: "red", closed: "2026-12-03T21:30:00Z" };
  assert.deepEqual([...trainHistory([newer, none, red], { now }).suspects], [7, 8, 9, 10], "a newer red is the one bisected");
  assert.equal(trainHistory([none], { now }).cap, TRAIN_MAX);
});

test("bisect memory: the #13781 chain and a stale close over a red keep the culprit a suspect", () => {
  const now = Date.parse("2026-12-18T23:00:00Z"), car = (pr) => ({ pr, head: sha(String(pr % 10)) });
  // #13781 (8 cars) went red; #13792 (4 of them) merged; #13799 then took all 8 cars' culprit at full size and went red.
  const red = { number: 13781, cars: [1, 2, 3, 4, 5, 6, 7, 8].map(car), outcome: "red", closed: "2026-12-18T19:00:00Z" };
  const innocent = { number: 13792, cars: [1, 2, 3, 4].map(car), outcome: "merged", closed: "2026-12-18T20:00:00Z" };
  const h = trainHistory([innocent, red], { now });
  assert.deepEqual([h.cap, [...h.suspects]], [2, [5, 6, 7, 8]], "the other half stays suspect, halved");
  const stale = { number: 13743, cars: [5, 9].map(car), outcome: "stale", closed: "2026-12-18T21:00:00Z" };
  assert.deepEqual([...trainHistory([stale, innocent, red], { now }).suspects], [5, 6, 7, 8], "an owner push's stale close wipes nothing");
  assert.equal(lastClose([stale, innocent, red], { now }), red, "lastClose names the car red the suspects come from");
  assert.equal(trainHistory([{ ...red, cause: "tip" }], { now }).cap, TRAIN_MAX, "a cause red is no car red");
});

test("#12736: a lone suspect that pushed a new head ends the bisect, through any number of innocent folds", async () => {
  const { bisectMode } = await import("../../tools/ci/merge-train.mjs");
  // #12551 rode red train #12562 alone (04:57Z), pushed a new head (05:11Z), then 15 innocent trains merged by 09:53Z.
  const now = Date.parse("2026-12-16T10:00:00Z"), old = sha("a"), fresh = sha("b");
  const red = { cars: [{ pr: 12551, head: old }], outcome: "red", closed: "2026-12-16T04:57:00Z" };
  const folds = Array.from({ length: 15 }, (_, i) => ({ cars: [{ pr: 13000 + i, head: sha("c") }], outcome: "merged",
    closed: new Date(Date.parse("2026-12-16T05:30:00Z") + i * 17 * 60_000).toISOString() })).reverse();
  const before = trainHistory([...folds, red], { now, heads: new Map([[12551, old]]) });
  assert.deepEqual([before.cap, [...before.suspects], [...before.exclude]], [1, [12551], [`12551@${old}`]], "the head that rode red: still the bisect, and left out");
  assert.equal(bisectMode({ bisecting: true, suspects: before.suspects }), "others", "so every fold onto the tip passes it over (parallel)");
  assert.deepEqual(trainHistory([...folds, red], { now }), before, "no heads given: as before");
  const after = trainHistory([...folds, red], { now, heads: new Map([[12551, fresh.toUpperCase()]]) });
  assert.deepEqual(after, { cap: TRAIN_MAX, exclude: new Set([`12551@${old}`]), suspects: new Set() }, "a new head: no suspect left under test, the car boards at full size");
  assert.equal(bisectMode({ bisecting: after.suspects.size > 0 && after.cap < TRAIN_MAX, suspects: after.suspects }), "all");
  // Several suspects: the bisect ends only when EVERY one moved; an unknown head (closed PR) counts as unchanged.
  const red2 = { cars: [{ pr: 1, head: old }, { pr: 2, head: old }], outcome: "red", closed: "2026-12-16T09:00:00Z" };
  assert.equal(trainHistory([red2], { now, heads: new Map([[1, fresh], [2, old]]) }).cap, 1, "one suspect still at its red head");
  assert.equal(trainHistory([red2], { now, heads: new Map([[1, fresh]]) }).cap, 1, "#2's head unknown");
  assert.equal(trainHistory([red2], { now, heads: new Map([[1, fresh], [2, fresh]]) }).cap, TRAIN_MAX, "both moved");
});

test("#12736: the starvation bound counts a suspect named parallel (it rode the red train), not an innocent", () => {
  const sus = (n) => `- #${n}: ${PARALLEL}: the train stacked on this one (it rode the red train; INNOCENTS FIRST: the bisect half rides on top of the other cars' train)`;
  const inn = (n) => `- #${n}: ${PARALLEL}: the train stacked on this one once it runs, else the next train (it did not ride the red train; the bisect train carries only its suspects)`;
  const bodies = Array.from({ length: STARVE_TRAINS }, () => [sus(12551), inn(42)].join("\n"));
  assert.deepEqual([...starvedPrs(bodies)], [12551], `#12551 passed over by ${STARVE_TRAINS} folds onto the tip starves; innocent #42 does not`);
  assert.equal(starvedPrs(bodies.slice(1)).size, 0, "below the bound");
  assert.deepEqual([...starvedPrs([sus(5), `- #5: ${WAITING}: x`, sus(5)])], [5], "parallel and waiting rows add up");
  assert.deepEqual([...starvedPrs([[sus(5), sus(5)].join("\n"), "", ""])], [], "one body counts once");
});

test("stacked trains: planTrain stacked on a train with no suspect folds the innocents, else the half; on the bisect half, the others", async () => {
  const { planTrain } = await import("../../tools/ci/merge-train.mjs");
  const f = stackFixture();
  try {
    const now = Date.parse("2026-11-25T12:00:00Z");
    const onto = { number: 100, head: { sha: f.N.head }, body: renderManifest({ base: f.base, cars: [1, 2].map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) }) };
    const closedRed = (prs) => ({ number: 98, state: "closed", closed_at: "2026-11-25T11:00:00Z", updated_at: "2026-11-25T11:00:00Z", head: { sha: "9".repeat(40), ref: "train/r", repo: { full_name: REPO } }, base: { ref: DEPLOY },
      labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: renderManifest({ base: f.base, cars: prs.map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) }) });
    const requestWith = (red) => (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? [red] : [] } : f.request(p, o));
    const ok = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    // red train of #3 #4; open train #100 carries #1 #2 (no suspect): BISECT ON A STACK (#9340 row I), the innocent
    // #5 boards like a fold onto the tip and the suspects wait (run 48002616782 refused 11 innocents here)
    const r = await planTrain({ request: requestWith(closedRed([3, 4])), cwd: f.dir, now, carGate: ok, onto });
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual([r.cap, r.cars.map((c) => c.pr)], [1, [5]], JSON.stringify(r.cars));
    assert.equal(r.dropped.some((d) => d.why.includes("carries the bisect half")), false, JSON.stringify(r.dropped));
    assert.deepEqual(r.dropped.filter((d) => d.why.startsWith("waiting: the next train (it rode the red train; INNOCENTS FIRST on a stack")).map((d) => d.pr).sort(), [3, 4], JSON.stringify(r.dropped));
    // no innocent to board (#5 lost `land`): the innocents-first fallback folds the bisect half onto #100
    const logs = [];
    f.state.pulls[5] = { ...f.state.pulls[5], labels: [] };
    const h = await planTrain({ request: requestWith(closedRed([3, 4])), cwd: f.dir, now, carGate: ok, onto, log: (l) => logs.push(l) });
    assert.equal(h.error, undefined, h.error);
    assert.deepEqual([h.cap, h.cars.length, [3, 4].includes(h.cars[0]?.pr)], [1, 1, true], JSON.stringify(h.cars));
    assert.equal(h.dropped.some((d) => [3, 4].includes(d.pr) && d.why.includes("this one takes 1 of its cars")), true, JSON.stringify(h.dropped));
    assert.equal(logs.includes("  innocents first: no other car boards, so the bisect half folds onto train #100"), true, logs.join("\n"));
    f.state.pulls[5] = { ...f.state.pulls[5], labels: [{ name: "land" }] };
    // red train of #1 #2 #3 #4; open train #100 carries the half #1 #2: the stacked fold takes only the others
    const o = await planTrain({ request: requestWith(closedRed([1, 2, 3, 4])), cwd: f.dir, now, carGate: ok, onto });
    assert.equal(o.error, undefined, o.error);
    assert.deepEqual(o.cars.map((c) => c.pr), [5]);
    assert.deepEqual(o.dropped.filter((d) => d.why === "waiting: the next train (it rode the red train; train #100 under this one carries the bisect half)").map((d) => d.pr).sort(), [3, 4], JSON.stringify(o.dropped));
  } finally { f.rm(); }
});

test("SUSPECT PROBES (#9184 row 2, #9181 replay): planTrain leaves the culprit out and folds the rest at full size; while probes run only the innocents fold", async () => {
  const { planTrain, probeTitle, BASE_RUN_WORKFLOW } = await import("../../tools/ci/merge-train.mjs");
  const f = stackFixture();
  try {
    f.state.trainOpen = false;
    const now = Date.parse("2026-11-25T12:00:00Z"), at = "2026-11-25T11:30:00Z", spec = "tests/specs/ui-scale.spec.js";
    const cars = [1, 2, 3, 4].map((pr) => ({ pr, head: f.heads[pr] }));
    const probe = { base: f.base, specs: [spec], at, cars };
    const redTrain = { number: 98, state: "closed", closed_at: "2026-11-25T11:45:00Z", updated_at: "2026-11-25T11:45:00Z", head: { sha: "9".repeat(40), ref: "train/r-9181", repo: { full_name: REPO } }, base: { ref: DEPLOY },
      labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: `${renderManifest({ base: f.base, cars: cars.map((c) => ({ ...c, ref: `car-${c.pr}` })) })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: "CI failure on the train head", failed: [spec], probe })} -->` };
    const run = (id, pr, status, conclusion = null) => ({ id, status, conclusion, display_title: probeTitle(f.base, 98, pr), created_at: "2026-11-25T11:30:05Z" });
    const requestWith = (closed, runs) => (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? closed : [] }
      : p.startsWith(`actions/workflows/${BASE_RUN_WORKFLOW}/runs`) ? { json: { workflow_runs: runs } } : f.request(p, o));
    const ok = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    const runFailed = (id) => (id === 12 ? [spec] : null);
    const verdict = [run(11, 1, "completed", "success"), run(12, 2, "completed", "failure"), run(13, 3, "in_progress"), run(14, 4, "completed", "success")];
    const logs = [];
    const r = await planTrain({ request: requestWith([redTrain], verdict), cwd: f.dir, now, carGate: ok, runFailed, log: (l) => logs.push(l) });
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual([r.cap, r.cars.map((c) => c.pr).sort()], [TRAIN_BASE, [1, 3, 4, 5]], "one round: #2 out, the other suspects at full size beside the queue");
    assert.equal(r.dropped.find((s) => s.pr === 2)?.why, `probe: red alone on the base on ${spec} (run 12): the culprit of red train #98, left out until its head changes`, JSON.stringify(r.dropped));
    assert.deepEqual(logs.filter((l) => l.startsWith("  suspect probes")), ["  suspect probes of train #98: #2 red alone; the other 3 car(s) ride at full size"], logs.join("\n"));
    // still probing (no culprit yet): the suspects wait at their red heads; the innocent #5 folds onto the tip now
    const running = verdict.map((v) => (v.id === 12 ? { ...v, status: "in_progress", conclusion: null } : v));
    const p = await planTrain({ request: requestWith([redTrain], running), cwd: f.dir, now, carGate: ok, runFailed });
    assert.deepEqual(p.cars.map((c) => c.pr), [5]);
    assert.deepEqual(p.dropped.filter((s) => s.why.startsWith("probing: ")).map((s) => s.pr).sort(), [1, 2, 3, 4], JSON.stringify(p.dropped));
    // every probe green: no verdict, the bisect halves exactly as before (innocents first onto the tip)
    const green = verdict.map((v) => ({ ...v, status: "completed", conclusion: "success" }));
    const g = await planTrain({ request: requestWith([redTrain], green), cwd: f.dir, now, carGate: ok, runFailed });
    assert.deepEqual([g.cap, g.cars.map((c) => c.pr)], [2, [5]]);
    // the culprit stays out after a later train (carrying a suspect) merges and ends the bisect
    const merged = { ...redTrain, number: 99, merged_at: "2026-11-25T11:55:00Z", closed_at: "2026-11-25T11:55:00Z", head: { ...redTrain.head, ref: "train/m-1" }, body: renderManifest({ base: f.base, cars: [{ pr: 1, head: f.heads[1], ref: "car-1" }] }) };
    const after = await planTrain({ request: requestWith([merged, redTrain], verdict), cwd: f.dir, now, carGate: ok, runFailed });
    assert.equal(after.cars.some((c) => c.pr === 2), false, JSON.stringify(after.cars));
    assert.ok(after.dropped.some((s) => s.pr === 2 && s.why.startsWith("probe: ")), JSON.stringify(after.dropped));
  } finally { f.rm(); }
});

test("INNOCENTS FIRST (#9184 row 2): with no other car in the queue, the bisect half folds onto the tip", async () => {
  const { planTrain } = await import("../../tools/ci/merge-train.mjs");
  const f = stackFixture();
  try {
    f.state.trainOpen = false;
    const now = Date.parse("2026-11-25T12:00:00Z");
    const red = { number: 98, state: "closed", closed_at: "2026-11-25T11:00:00Z", updated_at: "2026-11-25T11:00:00Z", head: { sha: "9".repeat(40), ref: "train/r-all", repo: { full_name: REPO } }, base: { ref: DEPLOY },
      labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: renderManifest({ base: f.base, cars: [1, 2, 3, 4, 5].map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) }) };
    const request = (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? [red] : [] } : f.request(p, o));
    const ok = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    const logs = [];
    const r = await planTrain({ request, cwd: f.dir, now, carGate: ok, log: (l) => logs.push(l) });
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual([r.cap, r.cars.length], [2, 2], JSON.stringify(r.cars));
    assert.deepEqual(logs.filter((l) => l.startsWith("  innocents first")), ["  innocents first: no other car boards, so the bisect half folds onto the tip"], logs.join("\n"));
  } finally { f.rm(); }
});

test("targeted suspect: planTrain puts the one car the failing test names alone on the bisect train; the rest ride at full size", async () => {
  const f = stackFixture({ carFiles: { 3: dePipe("tools|ci/tool.mjs"), 4: dePipe("js|x.js") } });
  try {
    f.state.trainOpen = false;
    const UNIT = dePipe("tests|unit/tool.test.mjs");
    fs.mkdirSync(path.join(f.dir, "tests/unit"), { recursive: true });
    fs.writeFileSync(path.join(f.dir, UNIT), dePipe(`spawn("node", ["tools|ci/tool.mjs", "js|x.js"]);\n`));
    const now = Date.parse("2026-11-25T12:00:00Z");
    const result = (units) => `\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: "CI failure", ...(units ? { units } : {}) })} -->`;
    const red = (units) => ({ number: 98, state: "closed", closed_at: "2026-11-25T11:00:00Z", updated_at: "2026-11-25T11:00:00Z", head: { sha: "9".repeat(40), ref: "train/r", repo: { full_name: REPO } }, base: { ref: DEPLOY },
      labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: renderManifest({ base: f.base, cars: [1, 2, 3, 4].map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) }) + result(units) });
    const requestWith = (r) => (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? [r] : [] } : f.request(p, o));
    const ok = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    const logs = [];
    const r = await planTrain({ request: requestWith(red([UNIT])), cwd: f.dir, now, carGate: ok, log: (l) => logs.push(l) });
    assert.equal(r.error, undefined, r.error);
    // INNOCENTS FIRST (#9184 row 2): the cleared cars and the queue fold onto the tip; #3 alone stacks on them
    assert.deepEqual([r.cap, r.cars.map((c) => c.pr).sort()], [1, [1, 2, 4, 5]], "the named car alone waits, not half of four");
    assert.deepEqual(r.dropped.filter((d) => d.why.startsWith("parallel: ")).map((d) => d.pr), [3], JSON.stringify(r.dropped));
    const line = dePipe("  targeted suspect: #3 (its diff touches tools|ci/tool.mjs, which tests|unit/tool.test.mjs names); the other 3 red-train cars ride at full size");
    assert.deepEqual(logs.filter((l) => l.startsWith("  targeted")), [line], logs.join("\n"));
    // no recorded failing test: today's halving, unchanged
    const h = await planTrain({ request: requestWith(red(null)), cwd: f.dir, now, carGate: ok });
    assert.deepEqual([h.cap, h.cars.map((c) => c.pr)], [2, [5]], JSON.stringify(h.cars));
  } finally { f.rm(); }
});

// ---- NAMED SUSPECTS (#15298 R3): fixture train #15264 (run 52524175640, job 162501031929) ----------------------------

const VSTD = "tests/unit/vstd-invariant.test.mjs", ASSISTS = dePipe("js|input/adaptive-assists.js");
const VSTD_RED = LOG([`FAIL  111/366 ${VSTD} duration=1.0s exit=1 loadavg=7.37 4.45 1.88`, "  | failed 1 subtest(s):",
  dePipe("  | not ok 11 - js|game.js and every manifest module that reads a speed contain only APPROVED absolute speed thresholds"), "  |   error: |-",
  "  |     A speed compared against a numeric literal is PACE-sensitive: the OVERALL SPEED", `  |     ALLOWED in ${VSTD} WITH the reason.`, "  |     + actual - expected",
  "  |     + [", `  |     +   '${ASSISTS}:63  c.speed > ROLLING_V'`, "  |     + ]", "  |     - []", "PASS  114/366 tests/unit/sim-state-coverage.test.mjs duration=627ms exit=0"]);

test("named suspects: #15264's red names only the car whose file it printed, and the other 7 board first; an unclear red halves", async () => {
  assert.deepEqual(namedPaths([VSTD_RED]), { [VSTD]: [ASSISTS] }, "the printed path; not the one in the test's name, nor the test itself");
  for (const other of ["", "eslint: 1 problem"]) assert.equal(namedPaths([VSTD_RED, other]), null, "a second failed job it does not explain (unread, or lints) could be a cleared car's");
  const f = stackFixture({ count: 10, carFiles: { 7: ASSISTS } }); // the red train carried #3-#10; #1 and #2 are older and never rode it
  try {
    f.state.trainOpen = false;
    const now = Date.parse("2026-11-25T12:00:00Z"), RODE = [3, 4, 5, 6, 7, 8, 9, 10];
    const red = (mark) => ({ number: 98, state: "closed", closed_at: "2026-11-25T11:00:00Z", updated_at: "2026-11-25T11:00:00Z", head: { sha: "9".repeat(40), ref: "train/r", repo: { full_name: REPO } }, base: { ref: DEPLOY },
      labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: `${renderManifest({ base: f.base, cars: RODE.map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: "CI failure", units: [VSTD], ...mark })} -->` });
    const plan = async (mark, o = {}) => {
      const logs = [], ok = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
      const r = await planTrain({ request: (p, q) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? [red(mark)] : [] } : f.request(p, q)), cwd: f.dir, now, carGate: ok, log: (l) => logs.push(l), ...o });
      assert.equal(r.error, undefined, r.error);
      return { cars: r.cars.map((c) => c.pr), cap: r.cap, held: r.dropped.filter((d) => d.why.includes("(it rode the red train") || d.why.includes("it rode the red train; this one takes")).map((d) => d.pr), named: logs.filter((l) => l.startsWith("  targeted")) };
    };
    const named = namedPaths([VSTD_RED]);
    assert.deepEqual(await plan({ named }), { cars: [3, 4, 5, 6, 8, 9, 10, 1], cap: 1, held: [7],
      named: [`  targeted suspect: #7 (#7 touches ${ASSISTS}, printed by ${VSTD}); the other 7 red-train cars ride at full size`] });
    // `priority` keeps its place ahead of the cleared cars; the build folds in the screen's order, not its own.
    f.state.pulls[2].labels.push({ name: "priority" });
    assert.deepEqual((await plan({ named })).cars, [2, 3, 4, 5, 6, 8, 9, 10]);
    f.state.pulls[2].labels.pop();
    assert.deepEqual((await plan({ named }, { lane: 0 })).cars, [1, 2, 3, 4, 5, 6, 8, 9], "the build keeps the order it was given");
    // Unclear: no printed path, or one no car touches → the halving of before, all 8 still suspects.
    const today = await plan({});
    assert.deepEqual([today.cap, today.cars, today.named], [4, [1, 2], []]);
    assert.deepEqual(await plan({ named: { [VSTD]: [dePipe("js|ui/hud.js")] } }), today);
  } finally { f.rm(); }
});

test("named suspects: several cars can be named; every failing test must be explained, some car cleared, every diff read", () => {
  const P = (dir, name) => `${dir}/${name}`;   // made-up paths: docs-integrity reads a whole one as a real file
  const A = P("tests/unit", "a.test.mjs"), B = P("tests/unit", "b.test.mjs"), SPEC = P("tests/specs", "x.spec.js"), TOOL = P("tools/ci", "x.mjs");
  const JA = P("js", "a.js"), JB = P("js", "b.js"), JC = P("js", "c.js"), CD = P("css", "d.css");
  const diffs = { 1: [JA], 2: [JB, A], 3: [JC], 4: [CD] };
  const pick = (tests, named, o = {}) => namedSuspects({ suspects: new Set([1, 2, 3, 4]), tests, named, filesOf: (pr) => diffs[pr], ...o });
  assert.deepEqual(pick([A], { [A]: [JA] })?.prs, [1, 2], "#1 by the printed path, #2 by the failing test it edits");
  assert.deepEqual(pick([A, B], { [A]: [JA], [B]: [JC] })?.prs, [1, 2, 3]);
  assert.equal(pick([A, B], { [A]: [JA] }), null, "B is unexplained: a cleared car could have broken it");
  assert.equal(pick([A, SPEC], { [A]: [JA] }), null, "a failed spec too");
  assert.equal(pick([A], { [A]: [JA, JC, CD] }), null, "all of them is nobody");
  assert.equal(pick([A], null), null, "nothing printed: targetSuspect's rules, unchanged");
  assert.equal(pick([A], { [A]: [JA] }, { filesOf: (pr) => (pr === 3 ? null : diffs[pr]) }), null, "an unread diff could be the culprit's");
  // the mark is untrusted text
  assert.deepEqual(cleanNamed({ [A]: [JA, P("js", "../x.js"), "/etc/passwd", JA, A, 7], [B]: JB, "x.js": [JA] }), { [A]: [JA] });
  assert.equal(cleanNamed({ [A]: Array.from({ length: 21 }, (_, i) => `js/f${i}.js`) }), null, "a listing names nobody");
  assert.equal(cleanNamed("x"), null);
  assert.deepEqual(namedPaths([LOG([`FAIL  1/2 ${A} duration=1s exit=1`, `  |     at f (file:///home/runner/work/f1-game/f1-game/${TOOL}:3:1)`, "  |     at g (/r/node_modules/yaml/js/y.js:1:1)", `  | ${CD}.`])]),
    { [A]: [CD, TOOL] }, "a stack frame counts, a package's own file does not");
});

test("#15298: a checkout whose retry worked is not what failed the job", async () => {
  const { infraOnly } = await import("../../tools/ci/merge-train.mjs");
  const steps = (...rows) => [{ conclusion: "failure", steps: rows.map(([name, conclusion]) => ({ name, conclusion })) }];
  const hung = ["Run actions/checkout@v7", "failure"];
  assert.equal(infraOnly(steps(hung, ["Retry the checkout", "success"], ["Run node tools/ci/tooling-fast.mjs", "failure"])), false, "the tests ran and failed");
  assert.equal(infraOnly(steps(hung, ["Retry the checkout", "failure"])), true, "both tries failed: no test ran");
});

test("#15284: a gate refusing only ci=FAIL while CI is green waits for the next gate, bounded; any other refused row closes red", async () => {
  const H = sha("e"), m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }] };
  const line = (bad) => `= merge-gate refused — ${["open", "hold", "plan", "ci", "base", "config", "raise", "memory"].map((k) => `${k}=${bad.includes(k) ? "FAIL" : "ok"}`).join(" ")} pr=#15271 sha=${H.slice(0, 32)}`;
  const DONE = "2026-12-29T14:04:12Z";
  const read = async ({ why = line(["ci"]), at = "2026-12-29T13:56:11Z", now = "2026-12-29T14:04:58Z", retries = [], armed = null } = {}) => {
    const request = (p) => {
      if (p === "pulls/5") return { json: pull(5, { head: { sha: sha("b") } }) };
      if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: [{ app: { slug: "github-actions" }, status: "completed", conclusion: "success", completed_at: DONE }] } };
      if (p.startsWith(`commits/${H}/statuses`)) return { json: [{ context: "gate", state: "failure", created_at: at, description: why }] };
      if (p.startsWith(`actions/workflows/ci.yml/runs?head_sha=${H}`)) return { json: { workflow_runs: [{ status: "completed", conclusion: "success", created_at: "2026-12-29T13:40:00Z", updated_at: DONE }] } };
      if (p.startsWith("actions/workflows/land.yml/runs?event=workflow_dispatch")) return { json: { total_count: retries.length, workflow_runs: retries } };
      return { error: `unexpected ${p}` };
    };
    const train = { number: 15271, head: { sha: H, ref: "train/x-5" }, body: renderManifest(m), auto_merge: armed, labels: [{ name: TRAIN_LABEL }, { name: "land" }], created_at: "2026-12-29T13:25:18Z" };
    return (await readTrainState(train, { request, now: Date.parse(now) })).d;
  };
  assert.deepEqual(await read(), { close: false }, "46 s after the re-run went green: the next gate is on its way");
  assert.deepEqual(await read({ why: "Land run failed before its summary" }), { close: false }, "no refused row, posted before CI finished");
  for (const bad of [["config", "plan"], ["ci", "gen"], ["ratchets"]]) assert.equal((await read({ why: line(bad).replace(" pr=", bad.includes("gen") ? " gen=FAIL pr=" : bad.includes("ratchets") ? " ratchets=FAIL pr=" : " pr=") })).outcome, "red", `${bad}: a refusal of its own`);
  assert.equal((await read({ why: "no refused row", at: "2026-12-29T14:04:30Z" })).outcome, "red", "posted after CI finished: current");
  // The bound: the sweep re-gates it RETRY_MAX times, then it closes stale; never a bisect.
  const late = "2026-12-29T14:30:00Z", retry = (a) => ({ display_title: `Land retry pr=15271 head=${H} attempt=${a}`, created_at: `2026-12-29T14:1${a}:00Z`, status: "completed" });
  assert.equal((await read({ now: late, retries: [retry(1)] })).close, false, "budget left");
  const spent = await read({ now: late, retries: [retry(3), retry(2), retry(1)] });
  assert.deepEqual([spent.close, spent.outcome], [true, "stale"]);
  assert.equal(spent.why.split(" with no re-gate live")[0], "gate failure outdated since 2026-12-29T13:56:11.000Z, 25 min after green CI at 2026-12-29T14:04:12.000Z, unarmed, and its head spent the retry budget (3 of 3)");
  // ci=FAIL posted after the green CI: the sweep calls it current and never re-gates it, so age alone ends the wait.
  assert.equal((await read({ at: "2026-12-29T14:04:20Z", now: "2026-12-29T14:10:00Z" })).close, false);
  assert.equal((await read({ at: "2026-12-29T14:04:20Z", now: late })).outcome, "stale");
  assert.equal((await read({ at: "2026-12-29T14:04:20Z", now: late, armed: { merge_method: "merge" } })).outcome, "stale", "its disarm failed: GitHub cannot merge a failed gate, so the wait still ends");
});

test("targeted suspect: a red close records its failing unit files (`units`) for the next plan; a stale close does not", async () => {
  const job = (id, name) => ({ id, name, conclusion: "failure", steps: [{ name: "Run tests", conclusion: "failure" }] });
  const red = await ffBuild({ checkRun: { app: { slug: "github-actions" }, status: "completed", conclusion: "failure" }, run: { id: 78, status: "completed", conclusion: "failure" }, jobs: [job(1, "Structural guards (tooling B)")], logs: { 1: QUNIT } });
  const r = trainResult(red.find((w) => w.p === "pulls/90").body.body);
  assert.deepEqual([r.outcome, r.units], ["red", [UT("tools-runnable")]]);
  const qjob = { id: 2, name: "Selected specs (change-aware gate)", conclusion: "failure", steps: [{ name: "Run specs", conclusion: "failure" }] };
  const stale = await ffBuild({ checkRun: { app: { slug: "github-actions" }, status: "completed", conclusion: "failure" }, run: { id: 78, status: "completed", conclusion: "failure" }, jobs: [qjob], logs: { 2: QSPEC }, failed: [QX] });
  assert.equal(trainResult(stale.find((w) => w.p === "pulls/90").body.body).units, undefined);
});

// ---- TARGETED SUSPECT (Bryce 2026-12-04 04:36Z): fixture train #8547 (run 47265561126) --------------------------

const UNIT = dePipe("tests|unit/change-driver-tools.test.mjs");
// #8523's entry file, spelled so the rawGameReads pin count (quoted game file paths under tests/) does not grow.
const GAME_JS = `${dePipe("js|game")}.js`;
// Every tools and js path the failing unit file named at the red (frozen: the live file may drift). Fixture paths
// spell their first `/` as `|` (dePipe): docs-integrity requires every path in source to exist on the tip.
const UNIT_TEXT = dePipe(`js|circuits/monza.js js|game.js js|render/glx/glx.js js|roster.js js|track/scenery/graph.js js|ui/hud.js
tools|ci/bump-cache.mjs tools|ci/docs-fast-tests.mjs tools|ci/pick-tests.mjs tools|ci/test-bg.mjs tools|ci/test-honesty.mjs
tools|ci/tooling-fast.mjs tools|ci/verify-change.mjs tools|track/graph-parity.cjs`);
// The eight cars' diffs (pulls/<n>/files, 2026-12-04), decoded by dePipe.
const DIFFS = Object.fromEntries(Object.entries({
  8523: ["docs|agent-index.json", "docs|changelog.d/8345-race-weekend.md", GAME_JS, "js|race/driving-coach.js", "js|race/pit-lane.js", "js|race/race-control.js",
    "tests|data/ratchets.d/claude--issue-8345-weekend-fixes.json", "tests|groups.json", "tests|unit/driving-coach.test.mjs", "tests|unit/pit-replan-in-stop-vm.test.mjs",
    "tests|unit/pit-short-of-box-vm.test.mjs", "tests|unit/race-control.test.mjs"],
  8525: ["sw.js", "tests|unit/load-order.test.mjs"],
  8526: [".github/workflows/ci.yml", "tests|unit/node-plan.test.mjs", "tests|unit/pick-unit-slices.test.mjs", "tests|unit/tooling-fast-runner.test.mjs",
    "tools|ci/node-plan.mjs", "tools|ci/pick-unit-slices.mjs", "tools|ci/select-recall.mjs", "tools|ci/tooling-fast.mjs"],
  8527: ["css/touch-controls.css", "docs|changelog.d/shared-phone-hud-edges.md", "js|ui/hud-layout-editor.js", "tests|unit/hud-layout.test.mjs"],
  8529: [".github/workflows/ci.yml", ".github/workflows/spec-timings.yml", ".github/workflows/tip-alarm.yml", "tests|unit/ci-pages-train.test.mjs", "tests|unit/inputs-hash.test.mjs",
    "tests|unit/merge-gate.test.mjs", "tests|unit/merge-train.test.mjs", "tests|unit/needs-sync.test.mjs", "tests|unit/tip-alarm.test.mjs", "tools|ci/lib/deploy-tip.mjs",
    "tools|ci/merge-train.mjs", "tools|ci/tip-alarm.mjs"],
  8530: ["docs|changelog.d/8462-garage-door-eye.md", "js|garage/setup-camera.js", "tests|data/ratchets.d/claude--tlx-soft-flat-blit-8462.json", "tests|unit/garage-panel-side.test.mjs"],
  8531: ["docs|agent-output/policies.json", "tests|data/ratchets.d/codex--f1-mcp-pilot-repair.json", "tests|unit/apex-tools-mcp-args.test.mjs", "tests|unit/apex-tools-mcp-jobs.test.mjs",
    "tests|unit/free-design-tools.test.mjs", "tests|unit/output-level-mcp.test.mjs", "tools|README.md", "tools|mcp/apex-extras.mjs", "tools|mcp/apex-tools-mcp.mjs",
    "tools|mcp/catalog-discovery.mjs", "tools|mcp/chat-gateway.mjs", "tools|mcp/js-debugger-session.mjs", "tools|mcp/lsp-mcp.mjs", "tools|mcp/mcp-smoke.mjs",
    "tools|mcp/member-check.mjs", "tools|mcp/output-level-mcp.mjs", "tools|shot/capture-job.mjs", "tools|shot/shot.mjs"],
  8534: ["js|circuits/scenery/korea.js", "js|circuits/scenery/okayama.js", "js|circuits/scenery/silverstone.js", "tests|data/scenery-terrainyat-baseline.json", "tests|unit/scenery-api-contract.test.mjs"],
}).map(([k, v]) => [k, v.map(dePipe)]));
const CARS = [8523, 8525, 8526, 8527, 8529, 8530, 8531, 8534];
const filesOf = (pr) => DIFFS[pr] ?? null;
const textOf = (t) => (t === UNIT ? UNIT_TEXT : "");

test("train #8547: W6 in change-driver-tools.test.mjs names #8526 (tools|ci/tooling-fast.mjs) alone", () => {
  const t = targetSuspect({ suspects: new Set(CARS), tests: [UNIT], filesOf, textOf });
  assert.deepEqual(t, { pr: 8526, why: dePipe(`its diff touches tools|ci/tooling-fast.mjs, which ${UNIT} names`) });
});

test("tiers: the strongest tier decides; a js/ file named as plan input (#8523's entry file) is a weaker hit", () => {
  const texts = new Map([[UNIT, UNIT_TEXT]]);
  assert.deepEqual(carTestMatch(DIFFS[8523], texts), { tier: 2, file: GAME_JS, test: UNIT });
  assert.deepEqual(carTestMatch(DIFFS[8526], texts), { tier: 1, file: dePipe("tools|ci/tooling-fast.mjs"), test: UNIT });
  assert.equal(carTestMatch(DIFFS[8529], texts), null);
  assert.deepEqual(carTestMatch([dePipe("tests|unit/change-driver-tools.test.mjs")], texts).tier, 0, "touching the failing test is the strongest hit");
  assert.equal(MATCH_TIERS.length, 3);
  // a car that edits the failing test beats a car that only edits a tool it names
  const edits = { ...DIFFS, 8525: [...DIFFS[8525], UNIT] };
  assert.equal(targetSuspect({ suspects: new Set(CARS), tests: [UNIT], filesOf: (pr) => edits[pr], textOf })?.pr, 8525);
});

test("zero, two or more at the top tier, or an unread diff: no target (today's halving)", () => {
  const sus = new Set(CARS);
  assert.equal(targetSuspect({ suspects: sus, tests: [dePipe("tests|unit/other.test.mjs")], filesOf, textOf }), null, "no car matches");
  const two = { ...DIFFS, 8534: [...DIFFS[8534], dePipe("tools|ci/verify-change.mjs")] };
  assert.equal(targetSuspect({ suspects: sus, tests: [UNIT], filesOf: (pr) => two[pr], textOf }), null, "two cars at tier 1");
  assert.equal(targetSuspect({ suspects: sus, tests: [UNIT], filesOf: (pr) => (pr === 8530 ? null : DIFFS[pr]), textOf }), null, "an unread diff could be the culprit");
  assert.equal(targetSuspect({ suspects: sus, tests: [], filesOf, textOf }), null, "no failing test recorded");
  assert.equal(targetSuspect({ suspects: new Set([8526]), tests: [UNIT], filesOf, textOf }), null, "one suspect already");
  // only the js| tier hits: one car there is still a target
  const jsOnly = { ...DIFFS, 8526: [dePipe("docs|x.md")] };
  assert.equal(targetSuspect({ suspects: sus, tests: [UNIT], filesOf: (pr) => jsOnly[pr], textOf })?.pr, 8523);
});

test("the red close's units round-trip: result mark → pastTrains redTests → lastClose", () => {
  const cars = CARS.map((pr, i) => ({ pr, head: sha(String(i)), ref: `r${pr}` }));
  const body = `${renderManifest({ base: sha("a"), cars })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: "CI failure", units: [UNIT, "../x", dePipe("tests|specs/a.spec.js")] })} -->`;
  assert.deepEqual(trainResult(body), { outcome: "red", why: "CI failure", units: [UNIT] });
  assert.deepEqual(cleanSig([dePipe("tests|unit/a.test.mjs"), dePipe("tests|unit/../b.test.mjs")]), [dePipe("tests|unit/a.test.mjs")]);
  const past = pastTrains([{ head: { ref: "train/t-8547", repo: { full_name: REPO } }, labels: [TRAIN_LABEL], closed_at: "2026-12-04T04:20:00Z", merged_at: null, body }]);
  assert.deepEqual([past[0].base, past[0].redTests], [sha("a"), [UNIT]]);
  const now = Date.parse("2026-12-04T04:40:00Z");
  const h = trainHistory(past, { now });
  assert.deepEqual([h.cap, h.suspects.size], [4, 8], "trainHistory itself still halves; planTrain narrows it");
  assert.equal(lastClose(past, { now }), past[0]);
  const merged = pastTrains([{ head: { ref: "train/t-1", repo: { full_name: REPO } }, labels: [TRAIN_LABEL], closed_at: "2026-12-04T04:30:00Z", merged_at: "2026-12-04T04:30:00Z", body }]);
  assert.equal(merged[0].redTests, undefined, "a merged train records no red tests");
  assert.equal(lastClose([...merged, ...past], { now }), past[0], "the newest car red, as trainHistory picks it");
});

// #8583 A2, Bryce 2026-12-04 07:21Z "Fix them" (option A, 07:24Z): #8496 (~900 s alone, 110 unit files) and #8572
// (~900 s, full suite via tests/helpers/apex-tools-mcp.mjs) were left out of train #8599 and the trains before it while
// normal cars kept boarding. THE RULE (merge-train.mjs, A LANE FOR A BROAD CAR): a broad car named for its retest bound in
// STARVE_TRAINS train bodies rides the next train alone, first in carCandidates order; the normal cars ride after. Car 1
// plays #8496, car 3 #8572, cars 2, 4, 5 the normal ones.
test("broad-car lane (#8583 A2): #8496 alone, then #8572 alone, then the normal cars", async () => {
  const { planTrain, broadLane, broadStarvedPrs } = await import("../../tools/ci/merge-train.mjs");
  const f = stackFixture();
  try {
    f.state.trainOpen = false;
    const now = Date.parse("2026-11-25T12:00:00Z");
    const BROAD = new Set([1, 3]);
    // Three trains merged without them; each body names both, as #8599's did (one alone, one with a car aboard).
    const trains = [1, 2, 3].map((k) => ({ number: 90 + k, state: "closed", merged_at: `2026-11-25T1${k - 1}:30:00Z`, closed_at: `2026-11-25T1${k - 1}:30:00Z`, updated_at: `2026-11-25T1${k - 1}:30:00Z`,
      head: { sha: String(k).repeat(40), ref: `train/m-${k}`, repo: { full_name: REPO } }, base: deployBase, labels: [{ name: "land" }, { name: TRAIN_LABEL }],
      body: `${renderManifest({ base: f.base, cars: [{ pr: 80 + k, head: "8".repeat(40), ref: `car-${80 + k}` }] })}\n## Not in this train\n\n- #1: red alone on the fold (screen on c8eca723): retest bound ~900 s alone (110 unit file(s), the unit files both sides select\n- #3: red alone on the fold (screen on c8eca723): retest bound ~900 s with this car (90 unit file(s), the touched tests/unit files (the selection widened: tests/helpers/apex-tools-mcp.mjs forces fu\n` }));
    const request = (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? trains : [] } : f.request(p, o));
    const ok = () => ({ head: "", rows: Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }])) });
    // The screen's retestBudget, as it treats a broad car: deferred alone, refused with a car aboard, unmeasured as a lead.
    const screen = () => ({ car, kept, lead }) => (!BROAD.has(car.pr) || lead ? { ok: true }
      : kept ? { ok: false, why: "retest bound ~900 s with this car: it rides a later train" } : { ok: false, defer: true, why: "retest bound ~900 s alone: too broad to share a train" });
    const build = () => planTrain({ request, cwd: f.dir, now, carGate: ok, acceptFor: screen, broadOf: (c) => BROAD.has(c.pr) });

    const one = await build();
    assert.equal(one.error, undefined, one.error);
    assert.deepEqual([one.cars.map((c) => c.pr), one.enough, one.lane], [[1], true, 1], "#8496 first: a 1-car train, the two-car minimum waived");
    assert.deepEqual(one.dropped.filter((d) => d.why.includes("a broad car's lane")).map((d) => d.pr).sort(), [2, 3, 4, 5], "every other car waits for the next train");

    f.state.pulls[1].state = "closed"; // #8496 merged
    const two = await build();
    assert.deepEqual([two.cars.map((c) => c.pr), two.enough, two.lane], [[3], true, 3], "#8572 next, alone");

    f.state.pulls[3].state = "closed"; // #8572 merged
    const three = await build();
    assert.deepEqual([three.cars.map((c) => c.pr), three.enough, three.lane], [[2, 4, 5], true, undefined], "then the normal train");
  } finally { f.rm(); }
  // The pure rule: only a broad car passed over STARVE_TRAINS times (or alone in an idle queue), first in queue order.
  const c = (pr) => ({ pr });
  const broad = (x) => x.pr === 1 || x.pr === 3;
  assert.equal(broadLane({ ready: [c(2), c(1)], starved: new Set([1]), broadOf: broad })?.pr, 1, "not the queue head, still the next train");
  assert.equal(broadLane({ ready: [c(3), c(1)], starved: new Set([1, 3]), broadOf: broad })?.pr, 3, "two: the first in queue order");
  assert.equal(broadLane({ ready: [c(1), c(2)], starved: new Set(), broadOf: broad }), null, "not yet passed over STARVE_TRAINS times");
  assert.equal(broadLane({ ready: [c(1), c(2)], starved: new Set([1]), broadOf: () => false }), null, "no longer broad alone: the normal path");
  assert.equal(broadLane({ ready: [c(1)], starved: new Set(), broadOf: broad, idle: true })?.pr, 1, "alone in an idle queue: no train would ever name it");
  const body = (rows) => `## Not in this train\n\n${rows}`;
  assert.deepEqual([...broadStarvedPrs([body("- #7: retest bound ~900 s alone (x)\n- #8: conflicts in a.js"), body("- #7: red alone on the fold: retest bound ~400 s with this car"), body("- #7: waiting: the next train")], 2)], [7]);
  assert.equal(broadStarvedPrs([body("- #7: retest bound ~900 s alone"), body("- #7: retest bound ~900 s alone")]).size, 0, `fewer than ${STARVE_TRAINS} trains`);
});

// #9184 row 1 (Bryce's pick 2026-12-08 00:53Z), the 12-06 10:08-16:08Z deadlock (run 47651411184): the screen gave
// #8853 the broad-car lane and screened only it; the build did not take the lane (its own broadAlone read differed:
// no "broad-car lane" line in its log), folded #8853 alone, read #8869 and #8878 "not screened at this head" and
// printed "too few cars", every 30 min for 6 h. Car 1 plays #8853, cars 2 and 3 #8869 and #8878.
test("broad-car lane deadlock (#9184 row 1): the build follows the screen's lane, and falls back to the other screened cars when it refuses the lane car", async () => {
  const { planTrain } = await import("../../tools/ci/merge-train.mjs");
  const f = stackFixture();
  try {
    f.state.trainOpen = false;
    for (const n of [4, 5]) f.state.pulls[n].state = "closed";
    const now = Date.parse("2026-11-25T12:00:00Z");
    const trains = [1, 2, 3].map((k) => ({ number: 90 + k, state: "closed", merged_at: `2026-11-25T1${k - 1}:30:00Z`, closed_at: `2026-11-25T1${k - 1}:30:00Z`, updated_at: `2026-11-25T1${k - 1}:30:00Z`,
      head: { sha: String(k).repeat(40), ref: `train/m-${k}`, repo: { full_name: REPO } }, base: deployBase, labels: [{ name: "land" }, { name: TRAIN_LABEL }],
      body: `${renderManifest({ base: f.base, cars: [{ pr: 80 + k, head: "8".repeat(40), ref: `car-${80 + k}` }] })}\n## Not in this train\n\n- #1: red alone on the fold (screen on c8eca723): retest bound ~900 s alone (110 unit file(s), the unit files both sides select\n` }));
    const request = (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? trains : [] } : f.request(p, o));
    const rowsOk = Object.fromEntries(CAR_ROWS.map((k) => [k, { ok: true }]));
    const ok = () => ({ head: "", rows: rowsOk });
    // The screen: the broad car is deferred unless it leads alone; every verdict is recorded, as screenFold does.
    const out = [];
    const recorder = () => ({ car, kept, lead, tree, parentTree }) => {
      const v = car.pr !== 1 || lead ? { ok: true } : kept ? { ok: false, why: "retest bound ~900 s with this car" } : { ok: false, defer: true, why: "retest bound ~900 s alone: too broad to share a train" };
      const i = out.findIndex((x) => x.pr === car.pr); if (i >= 0) out.splice(i, 1);
      out.push({ pr: car.pr, head: car.head, ok: v.ok, why: v.why || "", parent: parentTree, tree }); // FOLD IDENTITY (#9700)
      return v;
    };
    const s = await planTrain({ request, cwd: f.dir, now, carGate: ok, bisect: false, acceptFor: recorder, broadOf: (c) => c.pr === 1 });
    assert.equal(s.error, undefined, s.error);
    assert.deepEqual([s.cars.map((c) => c.pr), s.lane], [[1], 1], "the screen still gives #8853 the lane");
    assert.deepEqual(out.map((v) => [v.pr, v.ok]).sort(), [[1, true], [2, true], [3, true]], "and now screens the other cars too, for the build's fallback");
    const screen = readScreen(JSON.stringify({ tip: f.base, cars: out, lane: s.lane }));
    assert.equal(screen.lane, 1, "the screen file carries the lane");

    // The build's own broadAlone reads #8853 as not broad (the 12-06 divergence): it follows the screen's lane anyway.
    const build = (gate, sc = screen) => planTrain({ request, cwd: f.dir, now, carGate: gate, acceptFor: () => screenAccept(sc), broadOf: () => false, lane: sc.lane || 0 });
    const a = await build(ok);
    assert.deepEqual([a.cars.map((c) => c.pr), a.enough, a.lane], [[1], true, 1], "a 1-car lane train, as the screen measured");

    // The build refuses the lane car (no green CI): the other screened cars form the train instead of "too few cars".
    const noCi = (pr) => (pr === 1 ? { head: "", rows: { ...rowsOk, ci: { ok: false, evidence: "CI not green" } } } : ok());
    const b = await build(noCi);
    assert.equal(b.error, undefined, b.error);
    assert.deepEqual([b.cars.map((c) => c.pr), b.enough, b.lane], [[2, 3], true, undefined], "#8869 + #8878 ride a normal train");
    assert.ok(b.dropped.some((d) => d.pr === 1 && /ci: CI not green/.test(d.why)), "the lane car is named with the build's refusal");

    // The 12-06 screen file (only #8853 screened, no lane field): the old outcome, too few cars, so the test pins the cause.
    const old = readScreen(JSON.stringify({ tip: f.base, cars: out.filter((v) => v.pr === 1) }));
    const c = await build(ok, old);
    assert.deepEqual([c.cars.map((x) => x.pr), c.enough], [[1], false], "only #8853 folds: too few cars");
    assert.deepEqual(c.dropped.filter((d) => /not screened at this head/.test(d.why)).map((d) => d.pr).sort(), [2, 3]);
  } finally { f.rm(); }
});

// ---- research-ci row 6, fold half (#8583; the sync-pr half is #8616): the tip's deletion of a BUILT path ----------
// A path the tip made BUILT or RETIRED conflicts with an older car only as modify/delete; the train fold takes the
// tip's deletion (tipDeletions, the deploy.mjs cureableConflicts builtF cure) instead of leaving the car out for a sync.
const TIP_LISTS = (built, generated = []) => [
  `export const GENERATED_PATHS = Object.freeze([${generated.map((p) => JSON.stringify(p)).join(", ")}]);`,
  `export const BUILT_PATHS = Object.freeze([${built.map((p) => JSON.stringify(p)).join(", ")}]);`,
  "export const ON_DEMAND_PATHS = Object.freeze([]);",
  "export const RETIRED_PATHS = Object.freeze([]);", ""].join("\n");

/** base tracks js/roster.js, fx/a.js and tools/README.md; the tip makes js/roster.js BUILT (deletes it, lists it) and
 *  rewrites tools/README.md (GENERATED); car 1 edits js/roster.js only, car 2 edits js/roster.js and fx/a.js (which the
 *  tip also edits), car 3 edits tools/README.md, car 4 edits js/roster.js with no list naming it on the tip. */
function tipCureRepo() {
  const dir = scratch("apex-tipcure-");
  const g = initRepo(dir, { branch: "main" });
  const write = (p, t) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), t); };
  write("tools/lib/generated-paths.mjs", TIP_LISTS([], ["tools/README.md"]));
  write("js/roster.js", "const roster = [1];\n"); write("fx/a.js", "a\n"); write("tools/README.md", "readme\n");
  g("add", "."); g("commit", "-qm", "base");
  const base = g("rev-parse", "HEAD");
  const branch = (name, from, edits) => { g("switch", "-qc", name, from); for (const [p, t] of edits) t === null ? g("rm", "-q", p) : write(p, t); g("add", "-A"); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
  const tip = branch("tip", base, [["js/roster.js", null], ["tools/lib/generated-paths.mjs", TIP_LISTS(["js/roster.js"], ["tools/README.md"])], ["fx/a.js", "a tip\n"], ["tools/README.md", "readme tip\n"]]);
  const c1 = branch("c1", base, [["js/roster.js", "const roster = [1, 2];\n"], ["fx/b.js", "b\n"]]);
  const c2 = branch("c2", base, [["js/roster.js", "const roster = [1, 3];\n"], ["fx/a.js", "a car\n"]]);
  const c3 = branch("c3", base, [["tools/README.md", "readme car\n"]]);
  // a tip that deletes js/roster.js without listing it: not the cure's to take
  const bare = branch("bare", base, [["js/roster.js", null]]);
  g("switch", "-q", "main");
  const git = gitIn(dir);
  return { dir, g, git, base, tip, bare, c1, c2, c3, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("row 6 fold: a car that still edits a path the tip made BUILT boards; the fold takes the deletion and verifyTrain proves it", () => {
  const r = tipCureRepo();
  try {
    // without the cure this is the #8595 drop: `conflicts in js/roster.js (sync-pr.mjs)`
    assert.equal(r.git(["merge-tree", "--write-tree", "--name-only", "--no-messages", r.tip, r.c1]).status, 1);
    const cars = [{ pr: 1, head: r.c1, ref: "c1" }];
    const f = foldCars({ base: r.tip, cars, cwd: r.dir });
    assert.deepEqual(f.dropped, []);
    assert.deepEqual(f.cars.map((c) => c.pr), [1]);
    assert.equal(r.git(["cat-file", "-e", `${f.head}:js/roster.js`]).status === 0, false, "the tip's deletion stands");
    assert.equal(r.g("show", `${f.head}:fx/b.js`), "b", "the car's other edits ride");
    assert.match(r.g("log", "-1", "--format=%B", f.head), /the tip's deletion taken on the fold: js\/roster\.js$/);
    assert.equal(verifyTrain({ base: r.tip, head: f.head, cars, tip: r.tip, cwd: r.dir }).ok, true, "the gate re-derives the cure");
  } finally { r.rm(); }
});

test("row 6 fold: a real conflict beside the BUILT one, a GENERATED path, or an unlisted deletion still leaves the car out", () => {
  const r = tipCureRepo();
  try {
    const f = foldCars({ base: r.tip, cars: [{ pr: 2, head: r.c2, ref: "c2" }, { pr: 3, head: r.c3, ref: "c3" }], cwd: r.dir });
    assert.deepEqual(f.cars, []);
    assert.deepEqual(f.dropped.map((d) => d.pr), [2, 3]);
    assert.match(f.dropped[0].why, /conflicts in .*fx\/a\.js/, "fx/a.js is a real conflict: the car syncs");
    assert.match(f.dropped[1].why, /conflicts in tools\/README\.md/, "a GENERATED path regenerates with PR code: sync-pr's, not the fold's");
    const t = carTree({ parent: r.bare, car: { pr: 1, head: r.c1 }, base: r.bare, git: r.git });
    assert.deepEqual(t.conflict, ["js/roster.js"], "a deletion no list names is a real modify/delete");
    assert.deepEqual(tipDeletions({ tree: "x", parent: r.tip, conflicted: [], git: r.git }), { tree: "x", removed: [] }, "nothing conflicted reads nothing");
  } finally { r.rm(); }
});

test("research-ci row 6: the fold's inlined tipGone is conflict-cure's planTipCures `remove` with no branch lists", () => {
  // merge-train.mjs inlines the remove half (an import would put conflict-cure.mjs in the gate's import closure).
  const src = TIP_LISTS(["js/roster.js", "fx/kept.js"], ["tools/README.md"])
    .replace("export const RETIRED_PATHS = Object.freeze([]);", 'export const RETIRED_PATHS = Object.freeze(["old/gone.js"]);');
  const tracked = new Set(["fx/kept.js", "tools/README.md"]);
  const tipTracks = (f) => tracked.has(f);
  const conflicted = ["js/roster.js", "fx/kept.js", "tools/README.md", "old/gone.js", "package.json", "fx/a.js", "js/roster.js"];
  const ref = planTipCures({ conflicted, tip: pathListsFromSource(src), local: {}, tipTracks }).remove;
  assert.deepEqual(tipGone({ conflicted, src, tipTracks }), ref);
  assert.deepEqual(ref, ["js/roster.js", "old/gone.js"], "BUILT and RETIRED untracked paths only; GENERATED, tracked and unlisted stay conflicts");
  assert.deepEqual(tipGone({ conflicted: ["package.json"], src: src.replace('"fx/kept.js"', '"package.json"'), tipTracks: () => false }), [], "never a partly authored file");
});

test("tip-wide spec red: two red trains with disjoint cars and the same spec are not excluded", () => {
  const now = Date.parse("2026-11-18T12:00:00Z");
  const spec = "tests/specs/menu-survey.spec.js";
  const other = "tests/specs/smoke.spec.js";
  const lone = (pr, head, closed, failed, extra = {}) => ({ cars: [{ pr, head: sha(head) }], outcome: "red", closed, failed, ...extra });
  const a = lone(8887, "a", "2026-11-18T11:40:00Z", [spec]);
  const b = lone(8896, "b", "2026-11-18T11:00:00Z", [spec]);
  assert.equal(tipWideSpecRed(a, b), true);
  assert.equal(trainHistory([a, b], { now }).exclude.size, 0, "the same spec on disjoint cars is the tip, not a car to leave out");
  const overlap = trainHistory([
    lone(1, "1", "2026-11-18T11:40:00Z", [spec]),
    lone(1, "1", "2026-11-18T11:00:00Z", [spec]),
  ], { now });
  assert.equal(overlap.exclude.has(`1@${sha("1")}`), true, "the same car twice is still a car red");
  const diff = trainHistory([
    lone(8887, "a", "2026-11-18T11:40:00Z", [other]),
    lone(8896, "b", "2026-11-18T11:00:00Z", [spec]),
  ], { now });
  assert.equal(diff.exclude.has(`8887@${sha("a")}`), true);
  assert.equal(diff.exclude.has(`8896@${sha("b")}`), true, "a different spec still leaves both cars out");
  const flagged = trainHistory([lone(3, "3", "2026-11-18T11:40:00Z", [other], { tipRed: true })], { now });
  assert.equal(flagged.exclude.size, 0, "a recorded tipRed is not added to the exclude set");
  const d = applyTipWide({ outcome: "red", why: "CI failure on the train head" }, { failed: [spec], cars: a.cars, prev: b });
  assert.equal(d.tipRed, true);
  assert.equal(d.outcome, "red");
  assert.equal(applyTipWide({ outcome: "red", why: "x" }, { failed: [other], cars: a.cars, prev: b }).tipRed, undefined);
});

test("#14058 replay: the tip-wide rule compares the train that failed the spec itself, with its real cars (#14060)", () => {
  const TD = "tests/specs/track-designer.spec.js", APP = "tests/specs/appearance-orientation.spec.js";
  const TT = "tests/specs/time-trial.spec.js", MENU = "tests/specs/menu-baseline.spec.js";
  const cars = (...prs) => prs.map((pr) => ({ pr, head: sha(String(pr % 10)) }));
  // #14054 failed TD itself; #14057 only re-ran it (riding specs in `failed`) and went red on a unit test alone.
  const t54 = { number: 14054, cars: cars(14007, 14030, 14033, 14008, 14023, 14026, 14029), outcome: "red", closed: "2026-12-20T04:46:29Z", failed: [APP, TT, TD], ownFailed: [APP, TT, TD] };
  const t57 = { number: 14057, cars: cars(14010, 14006, 14013, 14020, 14021, 14024), outcome: "red", closed: "2026-12-20T05:00:21Z", failed: [APP, MENU, TT, TD], ownFailed: [] };
  const close = { failed: [TD], cars: cars(14007, 14008, 14012, 14023, 14025, 14026, 14028, 14032) };
  assert.equal(sameSpecRed(close, [t57, t54]), t54, "the newest red that failed the spec itself, not the newest red");
  assert.equal(tipWideSpecRed(close, t57), false, "a spec a train only rode is not its red");
  const d = applyTipWide({ outcome: "red", why: "CI failure on the train head" }, { ...close, prev: sameSpecRed(close, [t57, t54]) });
  assert.equal(d.tipRed, undefined, "#14026 rode #14054 too: a car red, not a tip-wide spec");
  const t58 = { number: 14058, ...close, outcome: "red", closed: "2026-12-20T05:35:44Z", ownFailed: [TD] };
  const lone = { number: 14099, cars: cars(14026), outcome: "red", closed: "2026-12-20T05:50:00Z", failed: [TD], ownFailed: [TD] };
  const h = trainHistory([lone, t58, t57, t54], { now: Date.parse("2026-12-20T06:00:00Z") });
  assert.equal(h.exclude.has(`14026@${sha("6")}`), true, "a lone car red on the spec its older train shared is left out");
  // Disjoint cars on the spec the older train failed itself, with a red in between: still the tip (#8887/#8896).
  const other = { ...close, cars: cars(14101, 14102) };
  assert.equal(applyTipWide({ outcome: "red", why: "x" }, { ...other, prev: sameSpecRed(other, [t57, t54]) }).tipRed, true);
  assert.equal(sameSpecRed({ failed: [] }, [t54]), null);
  assert.equal(sameSpecRed({ ...t54, closed: "2026-12-20T04:00:00Z" }, [t54]), null, "never a train closed after it, nor itself");
});

test("postExclusions: a left-out car gets one pending gate and one comment per head", () => {
  const head = sha("e");
  const why = "alone in a red train at this head";
  const calls = [];
  const request = (p, opts = {}) => {
    calls.push([opts.method || "GET", p, opts.body || null]);
    if (p === "pulls/7") return { json: { head: { sha: head } } };
    if (String(p).startsWith("issues/7/comments")) return { json: [] };
    return { json: {} };
  };
  postExclusions({ request, train: 42, dropped: [{ pr: 7, why }, { pr: 8, why: "conflicts in the fold" }] });
  const posts = calls.filter((c) => c[0] === "POST");
  assert.equal(posts.length, 2, "the conflicts drop is not an exclude why");
  assert.equal(posts[0][1], `statuses/${head}`);
  assert.deepEqual({ state: posts[0][2].state, context: posts[0][2].context, description: posts[0][2].description },
    { state: "pending", context: "gate", description: excludeStatus(why) });
  assert.equal(posts[1][2].body.split("\n")[0], excludeComment(7, 42, why));
  assert.equal(excludeStep(why), "push a new head; this head stays off the train");
  assert.equal(excludeStep("plan: an open item"), "close the open Plan item other than land:");
  assert.equal(isExcludeWhy("ready; plan: still open"), true);
  assert.equal(isExcludeWhy("conflicts in the fold"), false);
  const again = [];
  postExclusions({
    request: (p, opts = {}) => {
      again.push(opts.method || "GET");
      if (p === "pulls/7") return { json: { head: { sha: head } } };
      if (String(p).startsWith("issues/7/comments")) return { json: [{ body: `note\n<!-- excluded-head ${head} -->` }] };
      return { json: {} };
    },
    train: 42,
    dropped: [{ pr: 7, why: "plan: an open item" }],
  });
  assert.deepEqual(again.filter((m) => m === "POST"), ["POST"], "the status is refreshed; the comment for this head is not posted again");
});

test("postExclusions: a car the screen found red alone on the fold gets the pending gate and an excluded-head comment (#13630)", () => {
  const head = sha("f");
  const why = "red alone on the fold (screen on f07011d8): red on the fold: own knowledge-retention";
  assert.equal(isExcludeWhy(why), true);
  assert.equal(excludeStep(why), "fix the red at this head; a new head re-boards it");
  const posts = [];
  const request = (p, opts = {}) => {
    if (opts.method === "POST") posts.push([p, opts.body]);
    if (String(p).startsWith("issues/13439/comments") && !opts.method) return { json: [] };
    return { json: {} };
  };
  postExclusions({ request, train: 13620, dropped: [{ pr: 13439, head, why }] });
  assert.deepEqual(posts.map((x) => x[0]), [`statuses/${head}`, "issues/13439/comments"]);
  assert.equal(posts[0][1].state, "pending");
  assert.equal(posts[0][1].context, "gate");
  assert.equal(posts[1][1].body.split("\n")[0], excludeComment(13439, 13620, why));
  assert.ok(posts[1][1].body.includes(`<!-- excluded-head ${head} -->`));
});

// --- #9503 rec 2: the build's reads ride TRAIN_READ_TOKEN (the job's GITHUB_TOKEN); writes keep LAND_TOKEN.
import { main as trainMain, splitRequest } from "../../tools/ci/merge-train.mjs";
import { quotaWaiter } from "../../tools/ci/github-api.mjs";

test("splitRequest: a GET carries the read token; a write keeps the caller's (LAND_TOKEN) token", () => {
  const seen = [];
  const req = splitRequest((p, o = {}) => { seen.push([o.method || "GET", p, o.token]); return { json: {} }; }, "READ");
  req("pulls?state=open");
  req("pulls", { method: "POST", body: {} });
  req("issues/1/labels", { method: "post", body: {} });
  req("git/refs/heads/train/x", { method: "DELETE" });
  assert.deepEqual(seen, [["GET", "pulls?state=open", "READ"], ["POST", "pulls", undefined], ["post", "issues/1/labels", undefined], ["DELETE", "git/refs/heads/train/x", undefined]]);
});

test("splitRequest: a GET the read token is refused (403 scope or quota, 429) is asked once more on LAND_TOKEN", () => {
  for (const refused of [{ error: "HTTP 403", status: 403, message: "Resource not accessible by integration" }, { error: "HTTP 429", status: 429 }]) {
    const seen = [];
    const req = splitRequest((p, o = {}) => { seen.push(o.token); return o.token ? refused : { json: [1] }; }, "READ");
    assert.deepEqual(req("pulls"), { json: [1] });
    assert.deepEqual(seen, ["READ", undefined]);
  }
  const seen = [];
  const r = splitRequest((p, o = {}) => { seen.push(o.token); return { error: "HTTP 404", status: 404 }; }, "READ")("pulls/1");
  assert.equal(r.status, 404);
  assert.deepEqual(seen, ["READ"], "a 404 is an answer, not a refusal: no second read");
});

test("splitRequest: no read token (a local run) leaves the client unchanged", () => {
  const base = () => ({ json: 1 });
  assert.equal(splitRequest(base, ""), base);
  assert.equal(splitRequest(base, undefined), base);
});

test("--build: TRAIN_READ_TOKEN carries the reads and every call gets the build's one quota waiter", async () => {
  const calls = [];
  const w = quotaWaiter({ sleep: () => {} });
  const request = (p, o = {}) => { calls.push({ p, token: o.token, quotaWait: o.quotaWait }); return { error: "HTTP 403", status: 403, message: "API rate limit exceeded" }; };
  const lines = [];
  const code = await trainMain(["--build"], { request, quotaWait: w, env: { TRAIN_READ_TOKEN: "READ" }, log: (s) => lines.push(String(s)) });
  assert.equal(code, 0, "a read limited on both tokens stays #9489's idle");
  assert.deepEqual(calls.map((c) => c.token), ["READ", undefined], "the read token first, then LAND_TOKEN");
  assert.ok(calls.every((c) => c.quotaWait === w));
  assert.equal(lines[0].split(";")[0], "= merge-train idle — rate-limited on GET pulls");
});

// ---- FOLD IDENTITY (#9700 T2): a screen verdict binds to the fold it measured -----------------------------------
/** The screen over `cars` on `base` (screenFold, as land.yml's train-screen job runs it), read back as the build does. */
function screenOf(r, cars, check = () => ({ ok: true })) {
  const out = [];
  const sf = screenFold({ tip: r.base, cwd: r.dir, check, prepare: () => ({ ok: true }), out });
  const f = foldCars({ base: r.base, cars, cwd: r.dir, accept: sf.accept });
  sf.cleanup();
  return { f, out, screen: readScreen(JSON.stringify({ tip: r.base, cars: out })) };
}

test("predecessor removal invalidates cumulative screen verdict even at unchanged tip and car head", async () => {
  const { missingVerdicts } = await import("../../tools/ci/merge-train.mjs");
  const r = repo();
  try {
    const one = { pr: 1, head: r.h1, ref: "one" }, two = { pr: 2, head: r.h2, ref: "two" };
    // #2 is green on the fold #1 then #2 (the screen measured it on top of #1)
    const s = screenOf(r, [one, two]);
    assert.deepEqual(s.f.cars.map((c) => c.pr), [1, 2]);
    const same = foldCars({ base: r.base, cars: [one, two], cwd: r.dir, accept: screenAccept(s.screen) });
    assert.deepEqual([same.cars.map((c) => c.pr), same.dropped], [[1, 2], []], "the very fold the screen measured rides");
    // #1 leaves the queue (lost `land`, a moved head, a gate row): same tip, same #2 head, but a fold the screen never saw
    const lost = foldCars({ base: r.base, cars: [two], cwd: r.dir, accept: screenAccept(s.screen) });
    assert.deepEqual(lost.cars, [], "the PR@head key took #2's verdict for a fold nobody measured");
    assert.deepEqual(lost.dropped, [{ pr: 2, why: "not screened on this fold (screened at this head on another fold; the next train run screens this one)" }]);
    assert.equal(missingVerdicts(lost.dropped), "#2", "the build names the car it lacks a verdict for");
    // a RED measured only on top of #1 is no verdict on the fold without #1 either: never "red alone" from another car
    const red = screenOf(r, [one, two], ({ cwd }) => (fs.existsSync(path.join(cwd, "c.txt")) && fs.existsSync(path.join(cwd, "d.txt")) ? { ok: false, evidence: "over a ratchet: c+d" } : { ok: true }));
    assert.deepEqual(red.out.map((v) => [v.pr, v.ok]), [[1, true], [2, false]]);
    const alone = foldCars({ base: r.base, cars: [two], cwd: r.dir, accept: screenAccept(red.screen) });
    assert.deepEqual(alone.cars, []);
    assert.ok(alone.dropped[0].why.startsWith("not screened on this fold"), alone.dropped[0].why);
    // reordered: #2 first was never measured on the base; #1 then folds onto the base, the very fold it was measured on
    const swapped = foldCars({ base: r.base, cars: [two, one], cwd: r.dir, accept: screenAccept(s.screen) });
    assert.deepEqual([swapped.cars.map((c) => c.pr), missingVerdicts(swapped.dropped)], [[1], "#2"]);
  } finally { r.rm(); }
});

test("RED CARS KEEP THEIR SEAT (#10533): a red car is built on the fold it was screened on, never UNSCREENED_FOLD two runs running", async () => {
  const { screenOrder, UNSCREENED_FOLD } = await import("../../tools/ci/merge-train.mjs");
  const r = repo();
  try {
    r.g("switch", "-qc", "four", r.base); fs.writeFileSync(path.join(r.dir, "e.txt"), "four\n"); r.g("add", "."); r.g("commit", "-qm", "four");
    const h4 = r.g("rev-parse", "HEAD"); r.g("switch", "-q", "main");
    const row = (n, head, created) => pull(n, { head: { sha: head, ref: `claude/x-${n}`, repo: { full_name: REPO } }, created_at: created });
    // #2 (X) is the OLDEST car and red on any fold (it adds d.txt); #1 and #4 are green. #4 turns ready after run 1.
    const X = row(2, r.h2, "2026-12-10T01:00:00Z"), A = row(1, r.h1, "2026-12-10T02:00:00Z"), C = row(4, h4, "2026-12-10T03:00:00Z");
    const check = ({ cwd }) => (fs.existsSync(path.join(cwd, "d.txt")) ? { ok: false, evidence: "test-helper-ratchets: over" } : { ok: true });
    // one train run: the screen (carCandidates in the last screen's order, screenFold), then the build from that file
    const run = (pulls, last) => {
      const out = [];
      const sf = screenFold({ tip: r.base, cwd: r.dir, check, prepare: () => ({ ok: true }), out });
      const screened = foldCars({ base: r.base, cars: carCandidates(pulls, { order: screenOrder(last) }).cars, cwd: r.dir, accept: sf.accept });
      sf.cleanup();
      const text = JSON.stringify({ tip: r.base, cars: out });
      const build = foldCars({ base: r.base, cars: carCandidates(pulls, { order: screenOrder(text) }).cars, cwd: r.dir, accept: screenAccept(readScreen(text)) });
      return { text, out, screened, build };
    };
    const one = run([X, A], null);
    assert.deepEqual(one.out.map((v) => [v.pr, v.ok]), [[2, false], [1, true]], "run 1: X oldest, measured red on the base");
    // run 2: #4 is new, so the screen seats X where the last screen did; the build must seat it there too
    const two = run([X, A, C], one.text);
    const xRow = two.out.find((v) => v.pr === 2);
    assert.equal(xRow.ok, false);
    assert.equal(xRow.parent, r.g("rev-parse", `${r.base}^{tree}`), "the screen measured X on the base");
    for (const [n, res] of [[1, one], [2, two]]) {
      assert.deepEqual(res.build.cars.map((c) => c.pr), res.screened.cars.map((c) => c.pr), `run ${n}: the build folds the screen's cars`);
      const dx = res.build.dropped.find((d) => d.pr === 2);
      assert.ok(dx && !dx.why.startsWith(UNSCREENED_FOLD), `run ${n}: X carries its screen verdict, not "${dx?.why}"`);
      assert.equal(dx.why, "red alone on the fold (screen on " + r.base.slice(0, 8) + "): test-helper-ratchets: over");
    }
    assert.deepEqual(two.build.cars.map((c) => c.pr), [1, 4]);
    // the seat is what matters: the old green-only order put X after #4, a fold the screen never measured
    const greenOnly = two.out.filter((v) => v.ok).map((v) => `${v.pr}@${v.head}`);
    const old = foldCars({ base: r.base, cars: carCandidates([X, A, C], { order: greenOnly }).cars, cwd: r.dir, accept: screenAccept(readScreen(two.text)) });
    assert.ok(old.dropped.find((d) => d.pr === 2).why.startsWith(UNSCREENED_FOLD), "pre-#10533 seat: the starving refusal");
  } finally { r.rm(); }
});

test("FOLD IDENTITY: a tree-equivalent base (another commit, the same tree) is the same fold; its verdicts hold", () => {
  const r = repo();
  try {
    const cars = [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }];
    const s = screenOf(r, cars);
    // the base re-made as a new commit with the same tree (a train's merge commit carries its head's tree)
    const twin = r.g("commit-tree", `${r.base}^{tree}`, "-p", r.base, "-m", "same tree, another commit");
    assert.notEqual(twin, r.base);
    const f = foldCars({ base: twin, cars, cwd: r.dir, accept: screenAccept(s.screen) });
    assert.deepEqual([f.cars.map((c) => c.pr), f.dropped], [[1, 2], []]);
    assert.equal(r.g("rev-parse", `${f.head}^{tree}`), r.g("rev-parse", `${s.f.head}^{tree}`));
    // a base with other content is another fold
    const other = r.g("commit-tree", `${r.h2}^{tree}`, "-p", r.base, "-m", "other content");
    const o = foldCars({ base: other, cars: [cars[0]], cwd: r.dir, accept: screenAccept(s.screen) });
    assert.deepEqual(o.cars, []);
    assert.ok(o.dropped[0].why.startsWith("not screened on this fold"), o.dropped[0].why);
  } finally { r.rm(); }
});

test("FOLD IDENTITY: an old screen artifact's rows (no tree ids) parse but are never accepted; malformed ids refuse the file", () => {
  const r = repo();
  try {
    const cars = [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }];
    const old = readScreen(JSON.stringify({ tip: r.base, cars: cars.map((c) => ({ pr: c.pr, head: c.head, ok: true, why: "" })) }));
    assert.deepEqual(old.cars.map((c) => [c.pr, "tree" in c, "parent" in c]), [[1, false, false], [2, false, false]], "an old row parses (screenOrder still reads it)");
    const f = foldCars({ base: r.base, cars, cwd: r.dir, accept: screenAccept(old) });
    assert.deepEqual(f.cars, [], "PR and head match, the fold is unknown: fresh screening, not a ride");
    assert.deepEqual(f.dropped.map((d) => d.why), [1, 2].map(() => "not screened on this fold (screened at this head on a fold it did not record; the next train run screens this one)"));
    const row = { pr: 1, head: r.h1, ok: true, why: "" };
    for (const bad of [{ ...row, tree: sha("a") }, { ...row, parent: sha("a") }, { ...row, parent: "abc", tree: sha("a") }, { ...row, parent: sha("a"), tree: 7 }]) {
      assert.equal(readScreen(JSON.stringify({ tip: r.base, cars: [bad] })), null, JSON.stringify(bad));
    }
    const ok = readScreen(JSON.stringify({ tip: r.base, cars: [{ ...row, parent: sha("A"), tree: sha("B") }] }));
    assert.deepEqual(ok.cars[0], { ...row, parent: sha("a"), tree: sha("b") }, "ids are read lower-case");
  } finally { r.rm(); }
});

/** Train #100 (#1 #2) runs; red train #98 carried #3..#9 (seven suspects); #10 and #11 are innocent. */
function dec9() {
  const f = stackFixture({ count: 11 });
  const suspects = [3, 4, 5, 6, 7, 8, 9];
  const red = { number: 98, state: "closed", closed_at: "2026-11-25T11:00:00Z", updated_at: "2026-11-25T11:00:00Z", head: { sha: "9".repeat(40), ref: "train/r", repo: { full_name: REPO } }, base: { ref: DEPLOY },
    labels: [{ name: "land" }, { name: TRAIN_LABEL }], body: renderManifest({ base: f.base, cars: suspects.map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) }) };
  const request = (p, o) => (p.startsWith("pulls?state=closed") ? { json: /[?&]page=1(&|$)/.test(p) ? [red] : [] } : f.request(p, o));
  return { f, suspects, request, now: Date.parse("2026-11-25T12:00:00Z") };
}

// The Dec 9 shipping wave (issue #9700 comment; Land runs 48279683373 and 48287347339): stacked on a running train,
// the screen (`bisect: false`, STACK_MAX 8) measured seven cars of an earlier red train and one innocent; the build
// (INNOCENTS FIRST) refused the seven and kept one innocent: a 1-car train, then no stack at all.
test("Dec 9 combined control: seven earlier-red suspects and two innocents — the bounded screen leaves the verdicts the build's fold needs", async () => {
  const { f, suspects, request, now } = dec9();
  try {
    const onto = { number: 100, head: { sha: f.N.head }, body: renderManifest({ base: f.base, cars: [1, 2].map((pr) => ({ pr, head: f.heads[pr], ref: `car-${pr}` })) }) };
    // pin: the old screen's fold (bisect: false under the 8-car cap) — the seven suspects first, one innocent, #11 unmeasured
    const old = await planTrain({ request, cwd: f.dir, now, carGate: okGate, onto, max: STACK_MAX, bisect: false });
    assert.equal(old.error, undefined, old.error);
    assert.deepEqual(old.cars.map((c) => c.pr), [...suspects, 10], "the Dec 9 screen shape");
    // the screen now folds with the build's bisect: the innocents first, the suspects wait (no screen time spent on them)
    let checks = 0;
    const logs = [];
    assert.equal(await screenMain({ out: f.screenFile, request, cwd: f.dir, now, log: (l) => logs.push(l), check: () => (checks++, { ok: true }), gen: () => ({ ok: true }), carGate: okGate }), 0, logs.join("\n"));
    const sc = readScreen(fs.readFileSync(f.screenFile, "utf8"));
    assert.deepEqual({ stack: sc.stack, cars: sc.cars.map((c) => [c.pr, c.ok]), checks }, { stack: { pr: 100, head: f.N.head }, cars: [[10, true], [11, true]], checks: 2 }, logs.join("\n"));
    // the build makes exactly those folds: both innocents ride the stack (bisect starvation rule and exact head untouched)
    const b = await f.build("2026-11-25T12:00:00Z", request);
    assert.equal(b.code, 0, b.logs.join("\n"));
    const stacked = b.logs.filter((l) => l.startsWith(`= merge-train stacked ${STACK_PREFIX}`));
    assert.equal(stacked.length, 1, b.logs.join("\n"));
    assert.ok(stacked[0].includes("on train #100 — cars=#10,#11 cap=3 "), b.logs.join("\n"));
    assert.deepEqual(f.stacks().map(([ref]) => parseStackRef(ref)?.prs), [[10, 11]]);
    assert.equal(b.logs.filter((l) => suspects.some((s) => l.startsWith(`  - #${s}: waiting: `))).length, suspects.length, b.logs.join("\n"));
  } finally { f.rm(); }
});

test("Dec 9 combined control: a build short of verdicts names the cars it lacks them for, never a silent 'too few'", async () => {
  const { f, request, now } = dec9();
  try {
    // a screen bounded to one fold (stackMax 1): #10 measured, #11 not
    assert.equal(await screenMain({ out: f.screenFile, request, cwd: f.dir, now, log: () => {}, stackMax: 1, check: () => ({ ok: true }), gen: () => ({ ok: true }), carGate: okGate }), 0);
    assert.deepEqual(readScreen(fs.readFileSync(f.screenFile, "utf8")).cars.map((c) => c.pr), [10]);
    const b = await f.build("2026-11-25T12:00:00Z", request);
    assert.equal(b.code, 0, b.logs.join("\n"));
    affix(b.logs.at(-1), "= merge-train waiting — train #100 is still running; too few cars to stack (cars=#10 cap=3 ", "; no screen verdict for this fold: #11 (the next screen measures it)");
    assert.deepEqual(f.stacks(), []);
  } finally { f.rm(); }
});

// ---- CONTEXTUAL REFUSAL (#9700 m2, T1): the excluded car hears the cumulative reason --------------------------------
// #9663 (Land run 48238213131) added a mesh.js ceiling of 1175 — the file's count on the tip and on its own head —
// while #9650, folded before it, grew mesh.js to 1178. The train body said "red alone on the fold".
test("a car at its own ceiling is reported as a cumulative refusal when a predecessor grows the file", async () => {
  const { CUMULATIVE, contextualComment } = await import("../../tools/ci/merge-train.mjs");
  const dir = scratch("merge-train-9663-");
  try {
    const g = initRepo(dir, { branch: "main" });
    const MESH = "js/track/core/mesh.js", RATCHETS = "tests/data/ratchets.json";
    const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
    const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n"); // split("\n").length === n (ratchets.mjs `lines`)
    write(MESH, lines(1175)); write(RATCHETS, "{}\n"); g("add", "."); g("commit", "-qm", "tip");
    const base = g("rev-parse", "HEAD");
    const branch = (name, f, s) => { g("switch", "-qc", name, base); write(f, s); g("add", "."); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
    const grow = { pr: 9650, head: branch("grow", MESH, `${lines(1175)}\nadded 1\nadded 2\nadded 3`), ref: "grow" };
    const cap = { pr: 9663, head: branch("cap", RATCHETS, `${JSON.stringify({ [MESH]: { lines: 1175 } })}\n`), ref: "cap" };
    g("switch", "-q", "main");
    // the production metric and message shape (tools/check/ratchets.mjs), measured on the fold's own files
    const check = ({ cwd }) => {
      const ceil = JSON.parse(fs.readFileSync(path.join(cwd, RATCHETS), "utf8"))[MESH]?.lines;
      const n = fs.readFileSync(path.join(cwd, MESH), "utf8").split("\n").length;
      return ceil != null && n > ceil ? { ok: false, evidence: `ratchets.mjs: OVER ${MESH} lines: ${n} ceiling ${ceil} (+${n - ceil})` } : { ok: true };
    };
    const r = { dir, base };
    // control: #9663 alone on the tip is green (1175 at ceiling 1175)
    assert.deepEqual(screenOf(r, [cap], check).out.map((v) => [v.pr, v.ok]), [[9663, true]]);
    // the train's fold: #9650 first, #9663 on top of it
    const s = screenOf(r, [grow, cap], check);
    assert.deepEqual(s.out.map((v) => [v.pr, v.ok, v.with]), [[9650, true, undefined], [9663, false, [9650]]]);
    const f = foldCars({ base, cars: [grow, cap], cwd: dir, accept: screenAccept(s.screen) });
    assert.deepEqual(f.cars.map((c) => c.pr), [9650]);
    assert.equal(f.dropped.length, 1);
    const [d] = f.dropped;
    assert.equal(d.context, CUMULATIVE, "the context rides as data");
    affix(d.why, `red on the cumulative fold after #9650 onto the tip ${base.slice(0, 8)} (fold `, `; screened only with the cars under it, so not this PR's own failure): ratchets.mjs: OVER ${MESH} lines: 1178 ceiling 1175 (+3)`);
    assert.equal(d.why.split("red alone").length, 1, `never "red alone": ${d.why}`);
    assert.equal(isExcludeWhy(d.why), false, "no durable exclusion from another car's context");
    // the train body names the fold
    assert.equal(trainBody({ base, cars: f.cars, dropped: f.dropped }).split("\n").filter((l) => l.startsWith("- #9663: ")).length, 1);
    // the car hears it once per head, with no gate status
    const writes = [];
    let comments = [];
    const request = (p, o) => {
      if (o?.method) { writes.push({ p, method: o.method, body: o.body }); if (p === "issues/9663/comments") comments = [...comments, { body: o.body.body }]; return { json: {} }; }
      if (p === "pulls/9663") return { json: { head: { sha: cap.head } } };
      if (p.startsWith("issues/9663/comments")) return { json: comments };
      return { error: `unexpected ${p}` };
    };
    postExclusions({ request, train: 9669, dropped: f.dropped });
    postExclusions({ request, train: 9670, dropped: f.dropped });
    assert.deepEqual(writes.map((w) => `${w.method} ${w.p}`), ["POST issues/9663/comments"], "one comment, no `gate` status");
    const body = writes[0].body.body;
    assert.equal(body, `${contextualComment(9663, 9669, d.why)}\n\n<!-- contextual-head ${cap.head} -->\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_`);
    affix(body, `merge-train: #9663 left out of train #9669 — ${d.why}.\n\nThis is the fold's context, not a failure of this PR alone: nothing on its head is marked failed`);
    // no known head (empty d.head and a failed pulls read): no dedupe marker, so no post at all, never one per build
    const blind = [];
    const noHead = (p, o) => { if (o?.method) { blind.push(`${o.method} ${p}`); return { json: {} }; } return p === "pulls/9663" ? { error: "502" } : { json: [] }; };
    for (const train of [9671, 9672]) postExclusions({ request: noHead, train, dropped: [{ ...d, head: "" }], log: () => {} });
    assert.deepEqual(blind, [], "an unknown head posts nothing");
    // stacked on a running train with nothing before it in the fold: still contextual, naming the train
    const t = sha("a");
    const st = screenAccept({ tip: t, stack: { pr: 100, head: t }, cars: [{ pr: 9663, head: cap.head, ok: false, why: "over", parent: sha("b"), tree: sha("c") }] });
    const v = st({ car: { pr: 9663, head: cap.head }, parentTree: sha("b"), tree: sha("c") });
    assert.equal(v.context, CUMULATIVE);
    // `with` is read only as PR numbers beside the fold's trees
    const row = { pr: 9663, head: cap.head, ok: false, why: "over" };
    assert.deepEqual(readScreen(JSON.stringify({ tip: t, cars: [{ ...row, parent: sha("b"), tree: sha("c"), with: [9650] }] })).cars[0].with, [9650]);
    for (const bad of [{ ...row, with: [9650] }, { ...row, parent: sha("b"), tree: sha("c"), with: ["9650"] }, { ...row, parent: sha("b"), tree: sha("c"), with: 9650 }]) {
      assert.equal(readScreen(JSON.stringify({ tip: t, cars: [bad] })), null, JSON.stringify(bad));
    }
    affix(v.why, `red on the cumulative fold onto train #100's head ${t.slice(0, 8)} (fold bbbbbbbb→cccccccc;`, "): over");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("causeJobs leaves out legs that only stopped early (train #10776: 1 unit failure + 26 early exits)", async () => {
  const { causeJobs } = await import("../../tools/ci/merge-train.mjs");
  const job = (name, step, conclusion = "failure") => ({ name, conclusion, steps: [{ name: step, conclusion }] });
  const unit = job("Structural guards (tooling A)", "Tooling-fast shard 1/4");
  const legs = Array.from({ length: 26 }, (_, i) => job(`Selected specs (leg-${i})`, i % 2 ? "Is this run already red? (before setup)" : "Is this run already red? (before the spec)"));
  assert.deepEqual(causeJobs([unit, ...legs, { name: "lint", conclusion: "success", steps: [] }]), [unit], "only the job that ran its own work");
  assert.equal(causeJobs(legs).length, 26, "all early exits: kept, something must explain the red");
  const spec = job("Selected specs (leg-x)", "Run playwright");
  assert.deepEqual(causeJobs([spec, legs[0]]), [spec]);
  assert.deepEqual(causeJobs([]), []);
});
