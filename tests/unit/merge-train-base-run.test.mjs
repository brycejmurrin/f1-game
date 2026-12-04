// merge-train BASE RUN (#7906 m1, #7517 §3 row 5): a red train whose failed specs no other cause explains runs them on
// its base before the bisect. Fixtures follow train #8484 (2026-12-03): menu-survey.spec.js test #30 failed with a 5 s
// waitForFunction timeout and nothing proved which car caused it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import {
  baseRunVerdict, baseRunRequest, baseRunTitle, baseRedBulletin, baseRunInputs, BASE_RUN_MAX_MIN, BASE_RUN_WORKFLOW, BOARD_ISSUE,
  main, renderManifest, trainResult, trainHistory, pastTrains, redOnRedTip,
} from "../../tools/ci/merge-train.mjs";
import { BULLETIN_RE } from "../../tools/ci/tip-alarm.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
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
async function build({ comments = [], baseRuns = [], baseFailed = [MENU], at = min(0), dispatchError = null }) {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b"), ref: "claude/x" }] };
  const train = { number: 8484, head: { sha: sha("e"), ref: "train/x-5" }, body: renderManifest(m), labels: [{ name: "train" }, { name: "land" }], created_at: new Date(min(-60)).toISOString() };
  const writes = [], logs = [];
  let opens = 0;
  const request = (p, o) => {
    if (o?.method) { writes.push({ p, ...o }); return p.endsWith("/dispatches") && dispatchError ? { error: dispatchError } : { json: p.endsWith("/dispatches") ? null : {} }; }
    if (p.startsWith("pulls?state=open")) return opens++ ? { error: "stop here" } : { json: [train] };
    if (p.startsWith("pulls?state=closed")) return { json: [] };
    if (p === "pulls/5") return { json: { state: "open", head: { sha: sha("b") }, labels: [{ name: "land" }] } };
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
    runFailed: (id) => (id === 77 ? [MENU] : baseFailed), jobLog: () => log, readQuarantineOf: () => new Set() });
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
  assert.equal(wf["run-name"], "base-run ${{ inputs.base_sha }} ${{ inputs.base_run }}", "merge-train finds its run by baseRunTitle");
  assert.equal(baseRunTitle(sha("a"), 8484), `base-run ${sha("a")} train #8484`);
  assert.deepEqual(Object.keys(wf.on), ["workflow_dispatch"]);
  assert.deepEqual(Object.keys(wf.on.workflow_dispatch.inputs), ["specs", "base_sha", "base_run"]);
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
