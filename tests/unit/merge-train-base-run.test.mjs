// merge-train BASE RUN (#7906 m1, #7517 §3 row 5): a red train whose failed specs no other cause explains runs them on
// its base before the bisect. Fixtures follow train #8484 (2026-12-03): menu-survey.spec.js test #30 failed with a 5 s
// waitForFunction timeout and nothing proved which car caused it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import {
  baseRunVerdict, baseRunRequest, baseRunTitle, baseRedBulletin, baseRunInputs, BASE_RUN_MAX_MIN, BASE_RUN_WORKFLOW, BOARD_ISSUE,
  main, renderManifest, trainResult, trainHistory, pastTrains, redOnRedTip,
  PROBE_MAX, PROBE_NEXT, BISECT_NEXT, TRAIN_LABEL, probeTitle, cleanProbeCars, probeCarsOf, probeVerdict, probeOutcome, readProbes, failedTestsOf, cleanFailedTests,
  baseRedSpecs, testsOf, junitTestsOfRun, baseRunStep, bisectMode, bisectAccept, PARALLEL, closeProbe, probedReds, redCloseNext, applyTipWide,
} from "../../tools/ci/merge-train.mjs";
import { BULLETIN_RE } from "../../tools/ci/tip-alarm.mjs";
import { ROOT } from "../helpers/root.mjs";

const DEPLOY = "claude/f1-game-project-26h3ng";
const sha = (c) => c.repeat(40);
const MENU = "tests/specs/menu-survey.spec.js";
const OTHER = "tests/specs/smoke.spec.js";
const T0 = Date.parse("2026-12-03T22:00:00Z");
const min = (n) => T0 + n * 60_000;
const req = { base: sha("a"), specs: [MENU], at: new Date(T0).toISOString() };
const done = (conclusion, id = 900) => ({ id, status: "completed", conclusion });

test("baseRunVerdict: no request → dispatch; pending → wait until the cap, then the red stands", () => {
  assert.deepEqual(baseRunVerdict({ specs: [MENU], now: min(0) }), { act: "dispatch" });
  assert.equal(baseRunVerdict({ specs: [MENU], request: req, now: min(3) }).act, "wait", "not listed yet");
  assert.equal(baseRunVerdict({ specs: [MENU], request: req, run: { id: 900, status: "in_progress" }, now: min(20) }).act, "wait");
  const late = baseRunVerdict({ specs: [MENU], request: req, run: { id: 900, status: "queued" }, now: min(BASE_RUN_MAX_MIN + 1) });
  assert.deepEqual([late.act, late.cause], ["decide", null], "past the cap the red stands (bisect as today)");
  assert.deepEqual([baseRunVerdict({ specs: [], now: min(0) }).act, baseRunVerdict({ specs: ["../x.spec.js"], now: min(0) }).cause], ["decide", null], "nothing nameable to run");
});

test("baseRunVerdict: base red on every failed spec → cause base; base green, partial, cancelled or unread → the red stands", () => {
  const red = baseRunVerdict({ specs: [MENU], request: req, run: done("failure"), failedOnBase: [MENU], now: min(25) });
  assert.equal(red.act, "decide");
  assert.deepEqual(red.cause, { cause: "base", sig: [MENU], run: 900, why: `every failed spec also fails on the train's base in run 900 (${MENU})` });
  for (const [why, o] of [
    ["green on the base: a car's red", { run: done("success") }],
    ["one spec passed on the base", { run: done("failure"), failedOnBase: [OTHER], specs: [MENU, OTHER].sort() }],
    ["cancelled is not a verdict", { run: done("cancelled") }],
    ["failed specs unread", { run: done("failure"), failedOnBase: null }],
    ["the request named other specs", { run: done("failure"), failedOnBase: [OTHER], specs: [OTHER] }],
  ]) {
    const v = baseRunVerdict({ specs: [MENU], request: req, now: min(25), ...o });
    assert.deepEqual([v.act, v.cause], ["decide", null], why);
  }
});

test("baseRunRequest reads the newest mark for this base only; the title pins base and train", () => {
  const mk = (o) => `merge-train: … <!-- merge-train-base-run ${JSON.stringify(o)} -->`;
  const bodies = ["hello", mk({ base: sha("b"), specs: [MENU], at: "2026-12-03T21:00:00Z" }), mk({ ...req, specs: [MENU, "../evil"] }), "<!-- merge-train-base-run {bad -->"];
  assert.deepEqual(baseRunRequest(bodies, sha("a")), req, "junk spec paths are dropped");
  assert.equal(baseRunRequest(bodies, sha("c")), null);
  assert.equal(baseRunTitle(sha("a"), 8484), `base-run ${sha("a")} train #8484`);
});

test("a base cause closes stale with no bisect: the next train is full size and the cars are not suspects", () => {
  const d = redOnRedTip({ close: true, outcome: "red", why: "CI failure on the train head" }, null, { cause: "base", sig: [MENU], why: "w" });
  assert.deepEqual([d.outcome, d.cause, d.tipRed], ["stale", "base", true]);
  const cars = [1, 2, 3, 4, 5, 6].map((pr) => ({ pr, head: sha(String(pr)) }));
  const body = `${renderManifest({ base: sha("a"), cars })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "stale", why: d.why, cause: "base", sig: [MENU] })} -->`;
  const closed = pastTrains([{ number: 8484, head: { ref: "train/x" }, body, closed_at: new Date(min(30)).toISOString(), merged_at: null }]);
  assert.deepEqual(trainResult(body), { outcome: "stale", why: d.why, cause: "base", sig: [MENU] });
  const h = trainHistory(closed, { now: min(40), max: 20 });
  assert.deepEqual([h.cap, h.suspects.size], [20, 0]);
});

test("the base-red bulletin is a tip-red: line tip-alarm reads", () => {
  const b = baseRedBulletin({ cause: { cause: "base", sig: [MENU], run: 900 }, base: sha("a"), train: 8484 });
  const m = BULLETIN_RE.exec(b.split("\n")[0]);
  assert.deepEqual([m?.[1], m?.[2], m?.[3]], ["tip-red", "ci.yml", "900"]);
});

/** One --build against a red train #8484 (one car, #5), its CI run 77 red on MENU. `comments` the train PR's comments,
 *  `baseRuns` the listed workflow_dispatch ci.yml runs, `baseFailed` the base run's junit. → { writes, logs }. */
async function build({ comments = [], baseRuns = [], baseFailed = [MENU], trainTests = [], baseTests = null, at = min(0), dispatchError = null }) {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }] };
  const train = { number: 8484, head: { sha: sha("e"), ref: "train/x-5" }, body: renderManifest(m), labels: [{ name: "train" }, { name: "land" }], created_at: new Date(min(-60)).toISOString() };
  const writes = [], logs = [];
  let opens = 0;
  const request = (p, o) => {
    if (o?.method) { writes.push({ p, ...o }); return p.endsWith("/dispatches") && dispatchError ? { error: dispatchError } : { json: p.endsWith("/dispatches") ? null : {} }; }
    if (p.startsWith("pulls?state=open")) return opens++ ? { error: "stop here" } : { json: [train] };
    if (p.startsWith("pulls?state=closed")) return { json: [] };
    if (p === "pulls/5") return { json: { state: "open", head: { sha: sha("b") }, base: { ref: DEPLOY, repo: { full_name: REPO } }, labels: [{ name: "land" }] } };
    if (p.includes("check-runs?check_name=CI")) return { json: { check_runs: [{ app: { slug: "github-actions" }, status: "completed", conclusion: "failure" }] } };
    if (p.startsWith(`actions/workflows/ci.yml/runs?head_sha=${sha("e")}`)) return { json: { workflow_runs: [{ id: 77, status: "completed", conclusion: "failure" }] } };
    if (p.startsWith("actions/runs/77/jobs")) return { json: { jobs: [{ id: 2, name: "Selected specs (change-aware gate)", conclusion: "failure", steps: [{ name: "Run specs", conclusion: "failure" }] }] } };
    if (p.startsWith("issues/8484/comments")) return { json: comments.map((body) => ({ body })) };
    if (p.startsWith(`actions/workflows/${BASE_RUN_WORKFLOW}/runs?event=workflow_dispatch`)) { assert.equal(new URLSearchParams(p.split("?")[1]).get("branch"), DEPLOY); return { json: { workflow_runs: baseRuns } }; }
    if (p.includes("/statuses")) return { json: [] };
    if (p.startsWith("actions/workflows/pages.yml/runs")) return { json: { workflow_runs: [{ id: 1, conclusion: "success", head_sha: sha("a") }] } };
    return { error: `unexpected ${p}` };
  };
  const log = "2026-12-03T21:40:00Z   1) [chromium] › menu-survey.spec.js:212:3 › #30 … TimeoutError: page.waitForFunction: Timeout 5000ms exceeded.";
  await main(["--build"], { request, log: (l) => logs.push(l), now: at, tipCheck: () => ({ state: "green", jobs: [] }),
    runFailed: (id) => (id === 77 ? [MENU] : baseFailed), runFailedTests: () => trainTests, runTests: () => baseTests, jobLog: () => log, readQuarantineOf: () => new Set() });
  return { writes, logs };
}
const markOf = (writes) => writes.find((w) => w.p === "issues/8484/comments" && /merge-train-base-run/.test(w.body.body))?.body.body;

test("main --build, #8484 shape, round 1: the red train dispatches its failed spec on its base and stays open", async () => {
  const { writes } = await build({});
  const dp = writes.find((w) => w.p === `actions/workflows/${BASE_RUN_WORKFLOW}/dispatches`);
  assert.deepEqual(dp?.body, { ref: DEPLOY, inputs: { specs: MENU, base_sha: sha("a"), base_run: "train #8484" } });
  assert.deepEqual(baseRunRequest([markOf(writes)], sha("a")), req, "the request is recorded on the train PR");
  assert.equal(writes.find((w) => w.p === "pulls/8484"), undefined, "not closed while the base run runs");
  assert.equal(writes.filter((w) => w.p === "issues/5/comments").length, 0, "no car is blamed yet");
});

test("main --build round 2: the spec is red on the base too → stale (cause base), a tip-red bulletin, no culprit comment", async () => {
  const run = { ...done("failure"), display_title: baseRunTitle(sha("a"), 8484), created_at: new Date(min(1)).toISOString() };
  const { writes } = await build({ comments: [markOf((await build({})).writes)], baseRuns: [run], at: min(25) });
  const r = trainResult(writes.find((w) => w.p === "pulls/8484")?.body.body);
  assert.deepEqual([r.outcome, r.cause, r.sig, r.failed], ["stale", "base", [MENU], undefined], "its spec does not ride on: the tip carries it");
  const bulletin = writes.find((w) => w.p === `issues/${BOARD_ISSUE}/comments`);
  assert.equal(bulletin?.body.body, baseRedBulletin({ cause: { cause: "base", sig: [MENU], run: 900 }, base: sha("a"), train: 8484 }));
  assert.equal(writes.filter((w) => w.p === "issues/5/comments").length, 0);
  assert.equal(writes.find((w) => w.p.endsWith("/dispatches")), undefined, "no second dispatch");
});

test("main --build round 2: the base fails the same file on another test and passes the train's (#15838) → the car is blamed", async () => {
  const run = { ...done("failure"), display_title: baseRunTitle(sha("a"), 8484), created_at: new Date(min(1)).toISOString() };
  const { writes } = await build({ comments: [markOf((await build({})).writes)], baseRuns: [run], at: min(25),
    trainTests: [`${MENU} › pause doors`], baseTests: { failed: [`${MENU} › picker fits`], passed: [`${MENU} › pause doors`] } });
  const r = trainResult(writes.find((w) => w.p === "pulls/8484")?.body.body);
  assert.deepEqual([r.outcome, r.cause, r.failed], ["red", undefined, [MENU]]);
  assert.equal(writes.filter((w) => w.p === "issues/5/comments").length, 1, "the culprit comment goes out");
  assert.equal(writes.find((w) => w.p === `issues/${BOARD_ISSUE}/comments`), undefined, "no tip-red bulletin");
});

test("main --build round 2: the spec passes on the base → the red stands and the bisect blames as today", async () => {
  const run = { ...done("success"), display_title: baseRunTitle(sha("a"), 8484), created_at: new Date(min(1)).toISOString() };
  const { writes } = await build({ comments: [markOf((await build({})).writes)], baseRuns: [run], baseFailed: [], at: min(25) });
  const r = trainResult(writes.find((w) => w.p === "pulls/8484")?.body.body);
  assert.deepEqual([r.outcome, r.cause, r.failed], ["red", undefined, [MENU]]);
  assert.equal(writes.filter((w) => w.p === "issues/5/comments").length, 1, "the culprit comment goes out");
  assert.equal(writes.find((w) => w.p === `issues/${BOARD_ISSUE}/comments`), undefined);
});

test("main --build: a base run still queued past the cap, or a refused dispatch, keeps the red", async () => {
  const run = { id: 900, status: "queued", display_title: baseRunTitle(sha("a"), 8484), created_at: new Date(min(1)).toISOString() };
  const late = await build({ comments: [markOf((await build({})).writes)], baseRuns: [run], at: min(BASE_RUN_MAX_MIN + 5) });
  assert.equal(trainResult(late.writes.find((w) => w.p === "pulls/8484")?.body.body)?.outcome, "red");
  const early = await build({ comments: [markOf((await build({})).writes)], baseRuns: [run], at: min(10) });
  assert.equal(early.writes.find((w) => w.p === "pulls/8484"), undefined, "inside the cap it waits");
  const refused = await build({ dispatchError: "HTTP 422" });
  assert.equal(trainResult(refused.writes.find((w) => w.p === "pulls/8484")?.body.body)?.outcome, "red", "no base run (ci.yml lacks the inputs): as today");
  assert.equal(markOf(refused.writes), undefined);
});

test("baseRunInputs refuses anything but a spec list, a 40-hex sha and `train #<n>` (before checkout)", () => {
  const ok = { specs: `${MENU} ${OTHER}`, base_sha: sha("a"), base_run: "train #8484" };
  assert.deepEqual(baseRunInputs(ok), { ok: true, specs: [MENU, OTHER] });
  for (const [why, o] of [
    ["no specs", { specs: "" }], ["not a spec", { specs: ["tests", "unit", "x.test.mjs"].join("/") }], ["traversal", { specs: ["tests", "specs", "..", "x.spec.js"].join("/") }],
    ["shell text", { specs: `${MENU};rm` }], ["an option", { specs: `--grep=x ${MENU}` }], ["a duplicate", { specs: `${MENU} ${MENU}` }],
    ["too many", { specs: Array.from({ length: 41 }, (_, i) => `tests/specs/s${i}.spec.js`).join(" ") }],
    ["short sha", { base_sha: "abc123" }], ["a ref", { base_sha: "HEAD" }], ["upper hex", { base_sha: "A".repeat(40) }],
    ["base_run text", { base_run: "train #1; x" }], ["base_run zero", { base_run: "train #0" }],
  ]) assert.equal(baseRunInputs({ ...ok, ...o }).ok, false, why);
});

test("--base-run-check: a spec at a deploy-branch commit passes; an unknown sha or a missing spec is refused", async () => {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const run = async (env) => {
    const keep = { SPECS: process.env.SPECS, BASE_SHA: process.env.BASE_SHA, BASE_RUN: process.env.BASE_RUN }, out = [];
    Object.assign(process.env, { BASE_RUN: "train #8484", ...env });
    try { return { code: await main(["--base-run-check"], { cwd: ROOT, log: (l) => out.push(l) }), out }; }
    finally { for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  };
  assert.equal((await run({ SPECS: MENU, BASE_SHA: head })).code, 0);
  const gone = await run({ SPECS: MENU.replace("menu-survey", "no-such-file"), BASE_SHA: head });
  assert.deepEqual([gone.code, /not in/.test(gone.out.join(""))], [1, true]);
  const foreign = await run({ SPECS: MENU, BASE_SHA: "0".repeat(40) });
  assert.deepEqual([foreign.code, /not on the deploy branch/.test(foreign.out.join(""))], [1, true]);
  assert.equal((await run({ SPECS: "x", BASE_SHA: head })).code, 1);
});

test("base-run.yml: its run-name is baseRunTitle, it validates before checking out the base; ci.yml is untouched", () => {
  const wf = YAML.parse(fs.readFileSync(path.join(ROOT, ".github/workflows", BASE_RUN_WORKFLOW), "utf8"));
  assert.equal(wf["run-name"], "base-run ${{ inputs.base_sha }} ${{ inputs.base_run }}${{ inputs.car_pr && format(' car #{0}', inputs.car_pr) || '' }}", "merge-train finds its run by baseRunTitle (a probe: probeTitle)");
  assert.equal(baseRunTitle(sha("a"), 8484), `base-run ${sha("a")} train #8484`);
  assert.deepEqual(Object.keys(wf.on), ["workflow_dispatch"]);
  assert.deepEqual(Object.keys(wf.on.workflow_dispatch.inputs), ["specs", "base_sha", "base_run", "car_pr", "car_sha"]);
  const steps = wf.jobs.specs.steps, at = (pred) => steps.findIndex(pred);
  const check = at((s) => s.run === "node tools/ci/merge-train.mjs --base-run-check");
  const co = at((s) => s.run === 'git checkout --quiet --detach "$BASE_SHA"');
  assert.ok(check > 0 && co > check, "the inputs are validated before the base is checked out");
  assert.equal(steps.filter((s) => s.run && s.run.includes("${{")).length, 0, "no expression is interpolated into a shell line");
  assert.equal(steps.find((s) => s.with?.name === "spec-timings-junit-base-run")?.if, "always()", "junitFailedOfRun reads `spec-timings-junit-*`");
  const ci = YAML.parse(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8"));
  const names = Object.keys(ci.on.workflow_dispatch.inputs);
  assert.equal(names.filter((k) => ["specs", "base_sha", "base_run"].includes(k)).length, 0, "the base run adds no ci.yml input: ci.yml is exactly as before");
});

// ---- SUSPECT PROBES + INNOCENTS FIRST (#9184 row 2) ---------------------------------------------------------------
// A red train's cars each run its failed specs alone on its base, in parallel with the base run, instead of the serial
// 1/2 → 1/4 → 1 bisect; the non-suspect cars fold onto the tip at once. Fixtures are the real red trains: #8825 and
// #8829 (2026-12-06) and #9181 (2026-12-08, 4 cars, red on #9169 only, closed 00:59Z).

const REPO = "brycejmurrin/f1-game";
const PFX = "tests/specs/";
const MENU_BASELINE = `${PFX}menu-baseline.spec.js`, UI_SCALE = `${PFX}ui-scale.spec.js`;

// #8829 (2026-12-06): stacked on #8828, red on two specs, 4 cars.
const T8829 = { number: 8829, base: "f0f1c15ea476b017543f466ed61f2e0f9f1ab104", failed: [MENU_BASELINE, UI_SCALE], cars: [
  { pr: 8783, head: "7419c2d6".padEnd(40, "0") }, { pr: 8800, head: "3256b86c".padEnd(40, "0") },
  { pr: 8810, head: "b6ac4e5a".padEnd(40, "0") }, { pr: 8811, head: "78aa3d7c".padEnd(40, "0") }] };
// #9181 (2026-12-08 00:59Z): 4 cars, red on #9169 only. Its close named no failed spec (a near-total wipeout); the
// probe replay names the spec a probe would have run.
const T9181 = { number: 9181, base: "acb51bf2d40347954b58411d14c959e888737de2", cars: [
  { pr: 9166, head: "c8f0618e18e9ce48c8565218eb7ba0c10ca282b6" }, { pr: 9169, head: "2ff5591cf77a033b932317d655608a59c612b5b4" },
  { pr: 9171, head: "246596da9e3c519957956342e100dbcdff8791b0" }, { pr: 9172, head: "29dd6541341d820be71d73962aae606d83c99578" }] };
// #8825 (2026-12-06): 8 cars, red with no failed spec recorded.
const T8825 = { number: 8825, base: "8833b574fcf8503c9ac2b297a2173a8ed05e8497", cars: [8783, 8800, 8810, 8811, 8813, 8814, 8816, 8821].map((pr, i) => ({ pr, head: String(i + 1).repeat(40) })) };

const AT = "2026-12-08T00:20:00Z", T = Date.parse(AT);
const pmin = (n) => T + n * 60_000;
const run = (id, status, conclusion = null, title = "", at = AT) => ({ id, status, conclusion, display_title: title, created_at: at });

test("probeTitle extends baseRunTitle with the car; cleanProbeCars drops junk; probeCarsOf takes 2..PROBE_MAX valid cars", () => {
  assert.equal(probeTitle(T9181.base, 9181, 9169), `${baseRunTitle(T9181.base, 9181)} car #9169`);
  assert.deepEqual(cleanProbeCars([{ pr: 1, head: "A".repeat(40) }, { pr: 1, head: "b".repeat(40) }, { pr: "x", head: "c".repeat(40) }, { pr: 2, head: "short" }, null]), [{ pr: 1, head: "a".repeat(40) }]);
  assert.deepEqual(probeCarsOf(T9181.cars), T9181.cars, "#9181: all 4 cars probe");
  assert.deepEqual(probeCarsOf(T8825.cars), T8825.cars, "#8825: 8 cars is PROBE_MAX");
  assert.equal(PROBE_MAX, 8);
  assert.deepEqual(probeCarsOf([...T8825.cars, { pr: 9000, head: "9".repeat(40) }]), [], "a bigger red halves as before");
  assert.deepEqual(probeCarsOf([T9181.cars[0]]), [], "a lone car is already the culprit");
  assert.deepEqual(probeCarsOf([T9181.cars[0], { pr: 7, head: "nope" }]), [], "one unreadable car: no probes");
});

test("baseRunInputs: car_pr and car_sha together or not at all", () => {
  const base = { specs: MENU_BASELINE, base_sha: T8829.base, base_run: "train #8829" };
  assert.deepEqual(baseRunInputs(base), { ok: true, specs: [MENU_BASELINE] }, "the plain base run is unchanged");
  assert.deepEqual(baseRunInputs({ ...base, car_pr: "8800", car_sha: T8829.cars[1].head }).car, { pr: 8800, head: T8829.cars[1].head });
  for (const bad of [{ car_pr: "8800" }, { car_sha: T8829.cars[1].head }, { car_pr: "0", car_sha: T8829.cars[1].head }, { car_pr: "8800; rm", car_sha: T8829.cars[1].head }, { car_pr: "8800", car_sha: "HEAD" }]) {
    assert.equal(baseRunInputs({ ...base, ...bad }).ok, false, JSON.stringify(bad));
  }
});

test("probeVerdict: pending until the cap; green clears; red on a failed spec is the culprit; anything else no verdict", () => {
  const specs = [MENU_BASELINE, UI_SCALE];
  assert.equal(probeVerdict({ specs, at: AT, now: pmin(3) }).state, "pending", "not listed yet");
  assert.equal(probeVerdict({ specs, at: AT, run: run(1, "in_progress"), now: pmin(20) }).state, "pending");
  assert.equal(probeVerdict({ specs, at: AT, run: run(1, "queued"), now: pmin(BASE_RUN_MAX_MIN + 1) }).state, "unknown", "past the cap");
  assert.equal(probeVerdict({ specs, at: AT, run: run(1, "completed", "success"), now: pmin(20) }).state, "clear");
  assert.equal(probeVerdict({ specs, at: AT, run: run(1, "completed", "failure"), failed: [UI_SCALE], now: pmin(20) }).state, "culprit");
  assert.equal(probeVerdict({ specs, at: AT, run: run(1, "completed", "failure"), failed: [`${PFX}other.spec.js`], now: pmin(20) }).state, "unknown", "red on a spec the train did not fail");
  assert.equal(probeVerdict({ specs, at: AT, run: run(1, "completed", "failure"), failed: [], now: pmin(20) }).state, "unknown", "a conflicting fold: no junit");
  assert.equal(probeVerdict({ specs, at: AT, run: run(1, "completed", "cancelled"), failed: [UI_SCALE], now: pmin(20) }).state, "unknown", "cancelled is no verdict");
});

test("probeOutcome: any culprit wins; else any pending probes; else halving", () => {
  const v = (states) => new Map(T9181.cars.map((c, i) => [c.pr, { state: states[i], why: states[i] }]));
  const c = probeOutcome({ cars: T9181.cars, verdicts: v(["clear", "culprit", "pending", "clear"]) });
  assert.deepEqual([c.state, c.culprits.map((x) => x.pr)], ["culprit", [9169]], "#9181: #9169 named while #9171 still runs");
  assert.equal(probeOutcome({ cars: T9181.cars, verdicts: v(["clear", "pending", "clear", "clear"]) }).state, "probing");
  const all = probeOutcome({ cars: T9181.cars, verdicts: v(["clear", "clear", "clear", "clear"]) });
  assert.deepEqual([all.state, /together, or a flake/.test(all.why)], ["fallback", true], "every car green alone: the bisect halves");
  assert.equal(probeOutcome({ cars: T9181.cars, verdicts: v(["clear", "unknown", "clear", "clear"]) }).state, "fallback");
});

// The base-run step's own fake GitHub: comments on the train, base-run.yml runs, dispatches and posts recorded.
const gh = ({ comments = [], runs = [] } = {}) => {
  const writes = [];
  const request = (p, o) => {
    if (o?.method === "POST") { writes.push({ p, body: o.body }); return { json: {} }; }
    if (p.startsWith("issues/") && p.includes("/comments")) return { json: comments.map((body) => ({ body })) };
    if (p.startsWith(`actions/workflows/${BASE_RUN_WORKFLOW}/runs`)) return { json: { workflow_runs: runs } };
    return { error: `unexpected ${p}` };
  };
  return { request, writes };
};

test("#8829 replay: the red's first build dispatches the base run AND one probe per car, all at once, and records them", () => {
  const { request, writes } = gh();
  const logs = [];
  const v = baseRunStep({ request, train: T8829.number, base: T8829.base, specs: T8829.failed, now: T, runFailed: () => null, log: (l) => logs.push(l), cars: T8829.cars });
  assert.equal(v.act, "wait");
  const dispatches = writes.filter((w) => w.p === `actions/workflows/${BASE_RUN_WORKFLOW}/dispatches`);
  assert.equal(dispatches.length, 1 + T8829.cars.length, "the base run plus 4 probes, in one build: no serial chain");
  assert.deepEqual(dispatches[0].body.inputs, { specs: T8829.failed.join(" "), base_sha: T8829.base, base_run: "train #8829" }, "the plain base run is unchanged");
  assert.deepEqual(dispatches.slice(1).map((d) => [d.body.inputs.car_pr, d.body.inputs.car_sha, d.body.inputs.specs, d.body.ref]),
    T8829.cars.map((c) => [String(c.pr), c.head, T8829.failed.join(" "), DEPLOY]), "each car alone, the red's failed specs only");
  const mark = writes.find((w) => w.p === "issues/8829/comments").body.body;
  assert.equal(/SUSPECT PROBES/.test(mark), true, "the comment says why the cars run alone");
  const req = baseRunRequest([mark], T8829.base);
  assert.deepEqual(req.probes, T8829.cars, "the mark records the probes for the red close");
  assert.deepEqual(logs, []);
});

test("#8829 replay: a decided red hands its probes to the close; a base red (no car's red) does not", () => {
  const mark = `<!-- merge-train-base-run ${JSON.stringify({ base: T8829.base, specs: T8829.failed, at: AT, probes: T8829.cars })} -->`;
  const green = gh({ comments: [mark], runs: [run(900, "completed", "success", baseRunTitle(T8829.base, 8829))] });
  const v = baseRunStep({ request: green.request, train: 8829, base: T8829.base, specs: T8829.failed, now: pmin(25), runFailed: () => [], log: () => {}, cars: T8829.cars });
  assert.deepEqual([v.act, v.cause, v.probe], ["decide", null, { base: T8829.base, specs: T8829.failed, at: AT, cars: T8829.cars }]);
  assert.equal(green.writes.length, 0, "no second dispatch");
  const red = gh({ comments: [mark], runs: [run(900, "completed", "failure", baseRunTitle(T8829.base, 8829))] });
  const b = baseRunStep({ request: red.request, train: 8829, base: T8829.base, specs: T8829.failed, now: pmin(25), runFailed: () => T8829.failed, log: () => {}, cars: T8829.cars });
  assert.deepEqual([b.cause?.cause, b.probe], ["base", undefined]);
});

test("a red close's `probe` round-trips through trainResult and pastTrains; a merged train drops it", () => {
  const probe = { base: T9181.base, specs: [UI_SCALE], at: AT, cars: T9181.cars };
  const body = `${renderManifest({ base: T9181.base, cars: T9181.cars })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: "CI failure on the train head", failed: [UI_SCALE], probe })} -->`;
  assert.deepEqual(trainResult(body).probe, probe);
  const pr = { number: 9181, head: { ref: "train/t-9181", repo: { full_name: REPO } }, labels: [{ name: "land" }, { name: TRAIN_LABEL }], base: { ref: DEPLOY }, closed_at: "2026-12-08T00:59:00Z", merged_at: null, body };
  const [row] = pastTrains([pr]);
  assert.deepEqual([row.number, row.probe], [9181, probe]);
  assert.equal(pastTrains([{ ...pr, merged_at: "2026-12-08T00:59:00Z" }])[0].probe, undefined);
  const junk = `${renderManifest({ base: T9181.base, cars: T9181.cars })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", probe: { base: "x", cars: [] } })} -->`;
  assert.equal(trainResult(junk).probe, undefined, "an untrusted probe with no base or cars is dropped");
});

test("#9181 replay: readProbes names #9169 from its red probe; the others ride at full size in ONE round", () => {
  const specs = [UI_SCALE];
  const red = { number: 9181, cars: T9181.cars, probe: { base: T9181.base, specs, at: AT, cars: T9181.cars } };
  const t = (pr) => probeTitle(T9181.base, 9181, pr);
  const runs = [run(1, "completed", "success", t(9166), "2026-12-08T00:20:05Z"), run(2, "completed", "failure", t(9169), "2026-12-08T00:20:06Z"),
    run(3, "completed", "success", t(9171), "2026-12-08T00:20:07Z"), run(4, "completed", "success", t(9172), "2026-12-08T00:20:08Z"),
    run(0, "completed", "failure", t(9169), "2026-12-07T20:00:00Z"), // an older probe of another red: before the request, ignored
    run(5, "completed", "success", baseRunTitle(T9181.base, 9181), "2026-12-08T00:20:04Z")]; // the plain base run
  const { request } = gh({ runs });
  const po = readProbes({ red, request, runFailed: (id) => (id === 2 ? specs : null), now: pmin(22) });
  assert.deepEqual([po.state, po.culprits.map((c) => [c.pr, c.head])], ["culprit", [[9169, T9181.cars[1].head]]]);
  assert.equal(po.verdicts.get(9166).state, "clear");
  // the serial bisect this replaces: 4 suspects → 2 → 1, two more trains (~30 min each) before #9169 is alone
  assert.equal(trainHistory([{ cars: T9181.cars, outcome: "red", closed: "2026-12-08T00:59:00Z" }], { now: pmin(45) }).cap, 2);
  const unread = readProbes({ red, request: () => ({ error: "HTTP 502" }), runFailed: () => null, now: pmin(22) });
  assert.equal(unread.state, "fallback", "an unread list halves as before");
  assert.equal(readProbes({ red: { ...red, probe: undefined }, request, runFailed: () => null }).state, "fallback");
});

test("#14058 replay: a tip-wide red keeps its probe, and a car red alone on a green base-run is held (#14060)", () => {
  const specs = [UI_SCALE];
  const probe = { base: T9181.base, specs, at: AT, cars: T9181.cars };
  const prev = { number: 9100, cars: [{ pr: 1, head: sha("1") }], outcome: "red", closed: "2026-12-07T23:00:00Z", failed: specs };
  const d = applyTipWide({ outcome: "red", why: "CI failure on the train head" }, { failed: specs, cars: T9181.cars, prev });
  assert.equal(d.tipRed, true, "the same spec failed an older red on other cars");
  assert.deepEqual(closeProbe(d, probe), probe, "the tip-wide rule no longer drops the probe record");
  assert.equal(closeProbe({ ...d, cause: "base" }, probe), null, "a cause (no car's red) still drops it");
  assert.match(redCloseNext(d, { probe }), /SUSPECT PROBES decide first.*left out until its head changes/);
  assert.match(redCloseNext(d), /is not left out of the next train/, "no probe: the tip-wide note as before");
  const body = `${renderManifest({ base: T9181.base, cars: T9181.cars })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: d.why, failed: specs, tipRed: true, probe: closeProbe(d, probe) })} -->`;
  const pr = { number: 9181, head: { ref: "train/t-9181", repo: { full_name: REPO } }, labels: [{ name: "land" }, { name: TRAIN_LABEL }], base: { ref: DEPLOY }, closed_at: "2026-12-08T00:59:00Z", merged_at: null, body };
  const past = pastTrains([pr]);
  assert.deepEqual([past[0].tipRed, past[0].ownFailed], [true, specs]);
  const [red] = probedReds(past, { now: pmin(45) });
  assert.equal(red?.number, 9181, "planTrain reads a tip-wide red's probes");
  const t = (n) => probeTitle(T9181.base, 9181, n);
  const runs = [run(5, "completed", "success", baseRunTitle(T9181.base, 9181), "2026-12-08T00:20:04Z"),
    ...T9181.cars.map((c, i) => run(10 + i, "completed", i === 1 ? "failure" : "success", t(c.pr), "2026-12-08T00:20:06Z"))];
  const po = readProbes({ red, request: gh({ runs }).request, runFailed: (id) => (id === 11 ? specs : null), now: pmin(45) });
  assert.deepEqual([po.state, po.culprits.map((c) => [c.pr, c.head])], ["culprit", [[T9181.cars[1].pr, T9181.cars[1].head]]]);
});

test("#8825 replay: a red with no named failed spec dispatches nothing; the bisect halves, innocents first", () => {
  const { request, writes } = gh();
  const v = baseRunStep({ request, train: 8825, base: T8825.base, specs: [], now: T, runFailed: () => null, log: () => {}, cars: T8825.cars });
  assert.deepEqual([v.act, v.cause, v.probe, writes.length], ["decide", null, undefined, 0]);
  const h = trainHistory([{ cars: T8825.cars, outcome: "red", closed: "2026-12-06T10:00:00Z" }], { now: Date.parse("2026-12-06T10:30:00Z") });
  assert.equal(h.cap, 4);
  // INNOCENTS FIRST: the build onto the tip folds the other cars now; the bisect half stacks on top of them
  const onTip = bisectMode({ bisecting: true, suspects: h.suspects });
  assert.equal(onTip, "others");
  const queue = [...T8825.cars.map((c) => c.pr), 8830, 8831];
  const first = bisectAccept({ suspects: h.suspects, cap: h.cap, mode: onTip });
  assert.deepEqual(queue.filter((pr) => first({ car: { pr } }).ok), [8830, 8831]);
  assert.equal(first({ car: { pr: 8783 } }).why, `${PARALLEL}: the train stacked on this one (it rode the red train; INNOCENTS FIRST: the bisect half rides on top of the other cars' train)`);
  // stacked on the innocents: no other car is left, so planTrain's innocents-first fallback folds the half (#9340 row I)
  assert.equal(bisectMode({ bisecting: true, under: new Set([8830, 8831]), suspects: h.suspects }), "others");
  const second = bisectAccept({ suspects: h.suspects, cap: h.cap, mode: "suspects" });
  assert.deepEqual(queue.filter((pr) => pr < 8830 && second({ car: { pr } }).ok), [8783, 8800, 8810, 8811], "the half stacks on the innocents' train");
});

test("PROBE_NEXT tells the cars about the probes; BISECT_NEXT stays for a red without them", () => {
  assert.equal(/alone on the train's base/.test(PROBE_NEXT), true);
  assert.notEqual(PROBE_NEXT, BISECT_NEXT);
});

// #12055 fix 2 (train #12026, 2026-12-14: 8 cars onto 50bf00ad while the tip already failed menu-baseline.spec.js,
// base run 49378801557) and fix 5 (the halving bisect is untouched).
test("fix 2: tipBaseRed holds non-fixers only while the tip is the base a base run proved red", async () => {
  const { tipBaseRed, baseRedWait, TIP_RED, starvedPrs, WAITING, trainHistory: hist, trainSize, TRAIN_MAX, TRAIN_BASE } = await import("../../tools/ci/merge-train.mjs");
  const now = Date.parse("2026-12-14T20:30:00Z"), tip = "50bf00ad".padEnd(40, "0");
  const row = (o) => ({ number: 12026, base: tip, closed: "2026-12-14T20:06:28Z", outcome: "stale", cause: "base", sig: ["tests/specs/menu-baseline.spec.js"], tipRed: true, cars: [{ pr: 1, head: "b".repeat(40) }], ...o });
  assert.deepEqual(tipBaseRed([row()], tip, { now }), { train: 12026, specs: ["tests/specs/menu-baseline.spec.js"] });
  assert.equal(tipBaseRed([row()], "c".repeat(40), { now }), null, "a moved tip lifts the hold");
  // #16031 M1: another commit with the same content is the same base (a stacked train's base is the head below it)
  const other = "eec43175".padEnd(40, "0"), asked = [];
  assert.equal(tipBaseRed([row()], other, { now, sameTree: (a, b) => (asked.push([a, b]), true) })?.train, 12026, "the same tree holds");
  assert.deepEqual(asked, [[tip, other]]);
  assert.equal(tipBaseRed([row()], other, { now, sameTree: () => false }), null, "other content lifts the hold");
  assert.equal(tipBaseRed([row({ cause: "quarantine" })], tip, { now }), null, "only a base-run cause is a confirmed base red");
  assert.equal(tipBaseRed([row({ cause: undefined, tipRed: true })], tip, { now }), null, "a tip-wide guess is no base run");
  assert.equal(tipBaseRed([row({ closed: "2026-12-12T00:00:00Z" })], tip, { now }), null, "older than HISTORY_H");
  assert.equal(tipBaseRed([row()], "not-a-sha", { now }), null);
  const why = baseRedWait(tipBaseRed([row()], tip, { now }), tip);
  assert.equal(why, `${TIP_RED}: the deploy tip 50bf00ad is red on its own base (tests/specs/menu-baseline.spec.js; train #12026's base run): only a \`deploy:red\` fixer boards until the tip's content changes`);
  assert.equal(starvedPrs([`- #4: ${why}`, `- #4: ${why}`, `- #4: ${why}`]).size, 0, "a tip-red hold counts toward no starvation");
  assert.equal(starvedPrs([`- #4: ${WAITING}: x`, `- #4: ${WAITING}: x`, `- #4: ${WAITING}: x`]).has(4), true);
  // fix 5: a stale base-red close halves nothing; a car's red still halves the cap (unchanged).
  assert.equal(hist([row()], { now }).cap, TRAIN_MAX, "a base red is no car's red: no bisect (the ceiling is trainHistory's no-bisect value)");
  assert.deepEqual([TRAIN_BASE, trainSize([row()], { now }).size], [8, 8], "and the next train is full size: the base, neither grown nor shrunk");
  assert.ok(hist([row({ outcome: "red", cause: undefined, tipRed: undefined, cars: [1, 2, 3, 4].map((pr) => ({ pr, head: "b".repeat(40) })) })], { now }).cap < 8, "a car's red still halves");
});

// #13662: a SUSPECT PROBE red only on a test the train head passed frames no car. Train #13659 failed career.spec.js on
// one test (a real culprit); four innocent cars' probes failed the same spec on another test (the race-start hang,
// #13643) that passed on the train head, and each was held as a culprit.
const PB_AT = "2026-12-18T17:00:00Z", PB_NOW = Date.parse("2026-12-18T17:40:00Z");
const PB_SPECS = ["tests/specs/career.spec.js"];
const PB_HEAD_FAILED = ["tests/specs/career.spec.js › Career — saves › writes save version 3"];
const PB_HANG = ["tests/specs/career.spec.js › Career — isolation › …but it DOES reach the career itself"];
const pbRed = (id) => ({ id, status: "completed", conclusion: "failure" });

test("a probe red only on a test the train head passed names no culprit", () => {
  const v = probeVerdict({ specs: PB_SPECS, at: PB_AT, run: pbRed(50351922073), failed: PB_SPECS, tests: PB_HEAD_FAILED, failedTests: PB_HANG, now: PB_NOW });
  assert.equal(v.state, "unknown");
});

test("a probe red on a test the train head failed is still the culprit", () => {
  const v = probeVerdict({ specs: PB_SPECS, at: PB_AT, run: pbRed(1), failed: PB_SPECS, tests: PB_HEAD_FAILED, failedTests: [...PB_HEAD_FAILED, ...PB_HANG], now: PB_NOW });
  assert.equal(v.state, "culprit");
});

test("no test-level read (old marks, unread junit) keeps the spec-level verdict", () => {
  assert.equal(probeVerdict({ specs: PB_SPECS, at: PB_AT, run: pbRed(1), failed: PB_SPECS, now: PB_NOW }).state, "culprit");
  assert.equal(probeVerdict({ specs: PB_SPECS, at: PB_AT, run: pbRed(1), failed: PB_SPECS, tests: PB_HEAD_FAILED, failedTests: [], now: PB_NOW }).state, "culprit");
  assert.equal(probeVerdict({ specs: PB_SPECS, at: PB_AT, run: pbRed(1), failed: PB_SPECS, tests: [], failedTests: PB_HANG, now: PB_NOW }).state, "culprit");
});

test("train #13659 replay: the four innocents with the hang are not held; the real culprit is", () => {
  const base = "a".repeat(40), cars = [13621, 13624, 13627, 13636, 13648].map((pr, i) => ({ pr, head: String(i + 1).repeat(40) }));
  const runs = cars.map((c, i) => ({ id: 100 + i, status: "completed", conclusion: "failure", created_at: "2026-12-18T17:10:00Z", display_title: probeTitle(base, 13659, c.pr) }));
  const testsOf = (id) => (id === 101 ? PB_HEAD_FAILED : PB_HANG);
  const out = readProbes({
    red: { number: 13659, probe: { base, specs: PB_SPECS, at: PB_AT, cars, tests: PB_HEAD_FAILED } },
    request: () => ({ json: { workflow_runs: runs } }),
    runFailed: () => PB_SPECS, runFailedTests: testsOf, now: PB_NOW,
  });
  assert.equal(out.state, "culprit");
  assert.deepEqual(out.culprits.map((c) => c.pr), [13624]);
  for (const pr of [13621, 13627, 13636, 13648]) assert.equal(out.verdicts.get(pr).state, "unknown", `#${pr}`);
});

test("every probe red only on a test the head passed falls back (no culprit held)", () => {
  const cars = [{ pr: 1, head: "1".repeat(40) }, { pr: 2, head: "2".repeat(40) }];
  const v = () => probeVerdict({ specs: PB_SPECS, at: PB_AT, run: pbRed(9), failed: PB_SPECS, tests: PB_HEAD_FAILED, failedTests: PB_HANG, now: PB_NOW });
  const out = probeOutcome({ cars, verdicts: new Map([[1, v()], [2, v()]]) });
  assert.equal(out.state, "fallback");
});

test("failedTestsOf reads failed/errored testcases from a Playwright junit, skipping CDATA and passes", () => {
  const xml = `<testsuites><testsuite>
<testcase name="Career — isolation › …but it DOES reach the career itself" classname="specs/career.spec.js"><system-out><![CDATA[<testcase name="fake" classname="specs/x.spec.js"><failure/></testcase>]]></system-out><failure message="track build STALLED"/></testcase>
<testcase name="passes" classname="specs/career.spec.js"/>
<testcase name="A &amp; B" classname="specs/career.spec.js"><error/></testcase>
<testcase name="skipped" classname="specs/career.spec.js"><skipped/></testcase>
</testsuite></testsuites>`;
  assert.deepEqual(failedTestsOf(xml), ["tests/specs/career.spec.js › A & B", PB_HANG[0]]);
});

const SPEC = PB_SPECS[0];
test("cleanFailedTests drops ids that name no spec file", () => {
  assert.deepEqual(cleanFailedTests([`${SPEC} › t`, "no-spec › t", `${SPEC.replace("career", "../career")} › t`, 3, `${SPEC} › t`]), [`${SPEC} › t`]);
});

// #13960: a SUSPECT PROBE red only on a spec the train's own base run also failed frames no car. Train #13949 failed
// menu-baseline and ui-scale; its base run (50495677399) was red on menu-baseline (a tip-wide golden) and green on
// ui-scale. All seven probes failed menu-baseline and seven innocent cars were held; only #13934 (ui-scale) was the culprit.
const T13949 = { base: "c".repeat(40), at: "2026-12-19T14:00:00Z", now: Date.parse("2026-12-19T14:40:00Z") };
const redRun = (id) => ({ id, status: "completed", conclusion: "failure" });

test("probeVerdict: a probe red only on base-red specs is unknown; red on a base-green spec is still the culprit", () => {
  const specs = [MENU_BASELINE, UI_SCALE], at = T13949.at, now = T13949.now;
  const onlyA = probeVerdict({ specs, at, run: redRun(1), failed: [MENU_BASELINE], baseFailed: [MENU_BASELINE], now });
  assert.equal(onlyA.state, "unknown", onlyA.why);
  const both = probeVerdict({ specs, at, run: redRun(2), failed: [MENU_BASELINE, UI_SCALE], baseFailed: [MENU_BASELINE], now });
  assert.deepEqual([both.state, both.why.includes(UI_SCALE), both.why.includes(MENU_BASELINE)], ["culprit", true, false]);
  assert.equal(probeVerdict({ specs, at, run: redRun(3), failed: [MENU_BASELINE], baseFailed: null, now }).state, "culprit", "an unread base run keeps the old verdict");
  // test level: the base-red spec's tests overlap the train head's, but the car's ui-scale test is not the head's
  const tests = [`${MENU_BASELINE} › menu`, `${UI_SCALE} › scale 115`], failedTests = [`${MENU_BASELINE} › menu`, `${UI_SCALE} › scale 90`];
  assert.equal(probeVerdict({ specs, at, run: redRun(4), failed: [MENU_BASELINE, UI_SCALE], tests, failedTests, baseFailed: [MENU_BASELINE], now }).state, "unknown", "a base-red spec's test frames no car");
});

test("train #13949 replay: readProbes reads the base run and names only #13934", () => {
  const cars = [13919, 13933, 13934, 13937, 13941, 13942, 13944, 13945].map((pr, i) => ({ pr, head: String(i + 1).repeat(40) }));
  const specs = [MENU_BASELINE, UI_SCALE], made = "2026-12-19T14:00:30Z";
  const runs = [{ id: 50495677399, status: "completed", conclusion: "failure", created_at: made, display_title: baseRunTitle(T13949.base, 13949) },
    ...cars.map((c, i) => ({ id: 50495679000 + i, status: "completed", conclusion: "failure", created_at: made, display_title: probeTitle(T13949.base, 13949, c.pr) }))];
  const culpritRun = 50495679000 + cars.findIndex((c) => c.pr === 13934);
  const runFailed = (id) => (id === 50495677399 ? [MENU_BASELINE] : id === culpritRun ? specs : [MENU_BASELINE]);
  const out = readProbes({ red: { number: 13949, probe: { base: T13949.base, specs, at: T13949.at, cars } }, request: () => ({ json: { workflow_runs: runs } }), runFailed, now: T13949.now });
  assert.equal(out.state, "culprit");
  assert.deepEqual(out.culprits.map((c) => c.pr), [13934]);
  for (const c of cars) if (c.pr !== 13934) assert.equal(out.verdicts.get(c.pr).state, "unknown", `#${c.pr}`);
  // the base run green on both (or not listed): no filter, as before
  const green = runs.map((r) => (r.id === 50495677399 ? { ...r, conclusion: "success" } : r));
  const before = readProbes({ red: { number: 13949, probe: { base: T13949.base, specs, at: T13949.at, cars } }, request: () => ({ json: { workflow_runs: green } }), runFailed, now: T13949.now });
  assert.equal(before.culprits.length, cars.length);
});

// #15838: train #15787 failed three time-trial.spec.js tests its base run 52805850894 passed; the base failed a fourth.
const TT = `${PFX}time-trial.spec.js`, DOORS = `${TT} › coach, drills and pit strategy work through their pause doors`, PICKER = `${TT} › the Practice picker fits the phone`;
const TT_AT = "2026-12-30T17:00:00Z", TT_NOW = Date.parse("2026-12-30T17:40:00Z");

test("baseRedSpecs: a file is the base's red unless the base passed a test the train failed", () => {
  const of = (tests, onBase, failedOnBase = [TT]) => baseRedSpecs({ specs: [TT], failedOnBase, tests, onBase });
  assert.deepEqual(of([DOORS], { failed: [PICKER], passed: [DOORS] }), [], "another test of the file: not the base's red");
  assert.deepEqual(of([DOORS, PICKER], { failed: [PICKER], passed: [DOORS] }), [], "one of the train's two is its own");
  assert.deepEqual(of([DOORS], { failed: [DOORS], passed: [] }), [TT], "the same test");
  assert.deepEqual(of([DOORS], { failed: [DOORS], passed: [DOORS] }), [TT], "passed at one window size, failed at another: no pass");
  assert.deepEqual(of([DOORS], { failed: [PICKER], passed: [] }), [TT], "skipped or never run on the base: no pass");
  assert.deepEqual([of([], { failed: [PICKER], passed: [DOORS] }), of([DOORS], null), of(null, null)], [[TT], [TT], [TT]], "no readable ids: the file-level rule");
  assert.deepEqual(of([DOORS], { failed: [], passed: [DOORS] }, []), [], "green on the base");
});

test("testsOf splits passed, failed and skipped; junitTestsOfRun is null when unread", () => {
  const xml = `<testsuites><testcase name="a" classname="specs/time-trial.spec.js"/><testcase name="b" classname="specs/time-trial.spec.js"><failure>x</failure></testcase><testcase name="c" classname="specs/time-trial.spec.js"><skipped></skipped></testcase></testsuites>`;
  assert.deepEqual(testsOf(xml), { failed: [`${TT} › b`], passed: [`${TT} › a`] });
  assert.equal(junitTestsOfRun("123", { spawn: () => ({ status: 1 }) }), null);
});

test("#15787 replay: the base red on another test of the file keeps the train red and names the one car", () => {
  const base = "d".repeat(40), cars = [15674, 15703, 15706].map((pr, i) => ({ pr, head: String(i + 1).repeat(40) }));
  const mark = `<!-- merge-train-base-run ${JSON.stringify({ base, specs: [TT], at: TT_AT, probes: cars })} -->`;
  const listed = (id, title) => ({ id, status: "completed", conclusion: "failure", created_at: "2026-12-30T17:00:30Z", display_title: title });
  const runs = [listed(52805850894, baseRunTitle(base, 15787)), ...cars.map((c, i) => listed(100 + i, probeTitle(base, 15787, c.pr)))];
  const runTests = (id) => (id === 52805850894 ? { failed: [PICKER], passed: [DOORS] } : null);
  const { request } = gh({ comments: [mark], runs });
  const v = baseRunStep({ request, train: 15787, base, specs: [TT], now: TT_NOW, runFailed: () => [TT], log: () => {}, cars, baseTests: runTests, trainTests: () => [DOORS] });
  assert.deepEqual([v.act, v.cause, v.probe?.cars], ["decide", null, cars], v.why);
  // the innocents' probes meet the base's own red; only #15703 fails the train's test
  const out = readProbes({ red: { number: 15787, probe: { ...v.probe, tests: [DOORS] } }, request, runFailed: () => [TT], runFailedTests: (id) => (id === 101 ? [DOORS, PICKER] : [PICKER]), runTests, now: TT_NOW });
  assert.deepEqual([out.state, out.culprits.map((c) => c.pr)], ["culprit", [15703]]);
  for (const pr of [15674, 15706]) assert.equal(out.verdicts.get(pr).state, "unknown", `#${pr}`);
  // a probe whose test ids cannot be read is red on a file the base fails too: it blames nobody
  for (const ids of [() => [], () => null, () => { throw new Error("unread"); }]) {
    const u = readProbes({ red: { number: 15787, probe: { ...v.probe, tests: [DOORS] } }, request, runFailed: () => [TT], runFailedTests: ids, runTests, now: TT_NOW });
    assert.deepEqual([u.state, [...u.verdicts.values()].map((x) => x.state)], ["fallback", ["unknown", "unknown", "unknown"]]);
  }
});
