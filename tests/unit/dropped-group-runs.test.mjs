// dropped-group-runs — a ready plan's dropped spec counts only when a same-head, same-base browser-group run ran it
// green on attempt 1 (#5480; Bryce 2026-11-11 "Count the separate run"). One case per refusal, and the accept case.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parse as parseYAML } from "yaml";
import {
  decide, droppedSpecs, scriptSpecs, groupLine, groupRecordLine, parseGroupRecord, parseRunTitle, covers, passedSpecFiles, GROUP_RECORD_TITLE, GROUP_PLAN_TITLE, GROUP_WORKFLOW_PATH, QUEUE_JOB,
} from "../../tools/ci/dropped-group-runs.mjs";
import { runShardArgs, testedPair, prInput } from "../../tools/ci/remote-group.mjs";
import { selectedGateVerdict } from "../../tools/ci/selected-gate-verdict.mjs";
import { specsOf } from "../../tools/ci/select-specs.mjs";
import { ciWorkflow } from "../helpers/ci-workflow.mjs";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const OLD = "c".repeat(40);
const UI = "tests/specs/ui-scale.spec.js";
const HOOKS = "tests/specs/new-hooks.spec.js";
const GROUPS = { ui: [UI, "tests/specs/audio-smoke.spec.js"], hooks: [HOOKS] };
const uiShard = (i, conclusion = "success") => ({ id: i, name: `ui (${i}/2)`, conclusion });
const admission = (conclusion) => ({ id: 10, name: QUEUE_JOB, conclusion });
const bless = { id: 11, name: "Blessed baselines (ui)", conclusion: "skipped" };
// The exact refusal texts (whole strings, not patterns: the verdict job prints them as the reason a PR stays red).
const none = (spec, note = "") => `no green same-head, same-base llvmpipe browser-group run covers ${spec}${note ? ` (run 300: ${note})` : ""}`;
const tainted = (what) => `${UI}: ${what} — a group run that is not green on attempt 1 refuses it`;

// One green llvmpipe `ui` run on HEAD, attempt 1, PR merge ref on BASE, two shards that together ran ui-scale whole.
function world(over = {}) {
  const run = { id: 300, path: GROUP_WORKFLOW_PATH, event: "workflow_dispatch", head_sha: HEAD, status: "completed", conclusion: "success", run_attempt: 1, display_title: "browser group ui on cursor/x (llvmpipe)", ...over.run };
  const rec = (o = {}) => ({ head: HEAD, base: BASE, gl: "llvmpipe", flaky: true, group: "ui", ok: true, ...o });
  const jobs = over.jobs || [uiShard(1), uiShard(2)];
  // Each job: its plan record (what it would run, written before any spec) and its end record (what passed).
  const pair = (units, o = {}, p = {}) => [
    { title: GROUP_PLAN_TITLE, message: groupRecordLine(rec({ units, ...o, ...p })) },
    { title: GROUP_RECORD_TITLE, message: groupRecordLine(rec({ units, ...o })) },
  ];
  const u1 = over.rec1?.units || [UI], u2 = over.rec2?.units || ["tests/specs/audio-smoke.spec.js"];
  const notes = over.notes || {
    1: pair(u1, over.rec1, over.plan1),
    2: pair(u2, over.rec2, over.plan2),
  };
  return {
    dropped: [UI], count: "1", head: HEAD, base: BASE,
    runs: [run, ...(over.extraRuns || [])],
    groupSpecs: (g) => GROUPS[g] || null,
    jobsOf: (id) => (String(id) === String(run.id) ? jobs : (over.jobsOf ? over.jobsOf(id) : null)),
    annotationsOf: (jobId) => notes[jobId] || [],
    ...over.q,
  };
}

test("accept: every dropped spec ran green in a same-head, same-base llvmpipe group run on attempt 1, and the run is named", () => {
  const v = decide(world());
  assert.equal(v.accept, true, v.why);
  assert.deepEqual(v.runs, ["300"]);
  assert.equal(v.why, `dropped spec(s) ${UI} ran green in browser-group run(s) 300: same head ${HEAD.slice(0, 12)}, same base ${BASE.slice(0, 12)}, llvmpipe, attempt 1`);
});

test("accept: a fat spec covered by every piece j/k across shards", () => {
  const v = decide(world({ rec1: { units: [`${UI}#1/2`] }, rec2: { units: [`${UI}#2/2`] } }));
  assert.equal(v.accept, true, v.why);
  const half = decide(world({ rec1: { units: [`${UI}#1/3`] }, rec2: { units: [`${UI}#2/3`] } }));
  assert.equal(half.accept, false, "pieces 1/3 and 2/3 without 3/3 do not cover the file");
  assert.equal(half.why, none(UI));
});

test("browser-group scaffolding is separate from the shard inventory", () => {
  for (const result of ["skipped", "success"]) {
    const v = decide(world({ jobs: [admission(result), uiShard(2), bless, uiShard(1)] }));
    assert.equal(v.accept, true, v.why);
  }
  for (const job of [admission("failure"), { ...bless, conclusion: "success" }, { id: 12, name: "Unknown job", conclusion: "skipped" }]) {
    const v = decide(world({ jobs: [job, uiShard(1), uiShard(2)] }));
    assert.equal(v.accept, false, job.name);
  }
  assert.equal(decide(world({ jobs: [admission("success"), bless] })).accept, false);
});

test("count coverage requires a complete successful run and at least one passing receipt for the spec", () => {
  const countRun = {
    rec1: { countShard: "1/2", units: [`${UI}#1/2`] },
    plan1: { units: GROUPS.ui.map((file) => `${file}#1/2`) },
    rec2: { countShard: "2/2", units: [] },
    plan2: { units: GROUPS.ui.map((file) => `${file}#2/2`) },
  };
  const v = decide(world(countRun));
  assert.equal(v.accept, true, v.why);
  for (const jobs of [
    [uiShard(1)], [uiShard(1), uiShard(2, "failure")], [uiShard(1), uiShard(2, "skipped")],
    [uiShard(1), { ...uiShard(1), id: 2 }], [uiShard(1), { ...uiShard(2), name: "ui (2/3)" }],
  ]) assert.equal(decide(world({ ...countRun, jobs })).accept, false, JSON.stringify(jobs));
  const { annotationsOf } = world(countRun);
  assert.equal(decide(world({ ...countRun, notes: { 1: annotationsOf(1), 2: [] } })).accept, false);
  assert.equal(decide(world({ ...countRun, rec1: { ...countRun.rec1, units: [] } })).accept, false);
  assert.equal(decide(world({ ...countRun, rec2: { ...countRun.rec2, countShard: "1/2" } })).accept, false);
  assert.equal(decide(world({ ...countRun, rec2: { units: [] } })).accept, false);
  assert.equal(decide(world({ ...countRun, plan1: { units: [`${UI}#1/2`] } })).accept, false);
  assert.equal(decide(world({ ...countRun, plan2: { ...countRun.plan2, countShard: undefined } })).accept, false);
});

test("refuse: no group run at all, or only one on another sha", () => {
  assert.equal(decide(world({ q: { runs: [] } })).accept, false);
  const v = decide(world({ run: { head_sha: OLD } }));
  assert.equal(v.accept, false);
  assert.equal(v.why, none(UI));
});

test("refuse: a re-run attempt (green only on attempt 2)", () => {
  const v = decide(world({ run: { run_attempt: 2 } }));
  assert.equal(v.accept, false);
  assert.equal(v.why, tainted("run 300 (group ui) is completed/success, attempt 2"));
});

test("refuse: a failed or cancelled group run, and a still-running one", () => {
  for (const [status, conclusion] of [["completed", "failure"], ["completed", "cancelled"], ["in_progress", null], ["queued", null]]) {
    const v = decide(world({ run: { status, conclusion } }));
    assert.equal(v.accept, false, `${status}/${conclusion}`);
    assert.equal(v.live, status !== "completed", "only a queued or running group run is worth the bounded wait");
  }
});

test("refuse: a red group run of the spec beside a green one (a pass after a red is a retry, rule 9)", () => {
  const red = { id: 299, path: GROUP_WORKFLOW_PATH, event: "workflow_dispatch", head_sha: HEAD, status: "completed", conclusion: "failure", run_attempt: 1, display_title: "browser group ui on cursor/x (llvmpipe)" };
  const v = decide(world({ extraRuns: [red] }));
  assert.equal(v.accept, false);
  assert.equal(v.why, tainted("run 299 (group ui) is completed/failure, attempt 1"));
  // A red run of a group that does NOT contain the spec does not taint it.
  const other = { ...red, display_title: "browser group hooks on cursor/x (llvmpipe)" };
  assert.equal(decide(world({ extraRuns: [other] })).accept, true);
});

// #5871 (#5491 af41faed): taint is judged among runs on the same head AND the same base. A red `ui` run whose plan
// records name another base tested a different merge pair; it must not taint a green same-base run.
function redOn(planBases, extra = {}, auxiliaries = []) {
  const red = { id: 299, path: GROUP_WORKFLOW_PATH, event: "workflow_dispatch", head_sha: HEAD, status: "completed", conclusion: "failure", run_attempt: 1, display_title: "browser group ui on cursor/x (llvmpipe)", ...extra };
  const jobs = planBases.map((_, i) => ({ id: 90 + i, name: `ui (${i + 1}/${planBases.length})`, conclusion: i ? "success" : "failure" }));
  const plan = (base) => ({ title: GROUP_PLAN_TITLE, message: groupRecordLine({ head: HEAD, base, gl: "llvmpipe", flaky: true, group: "ui", ok: true, units: [UI] }) });
  const base = world({ extraRuns: [red], jobsOf: (id) => (String(id) === "299" ? [...jobs, ...auxiliaries] : null) });
  const notesOf = base.annotationsOf;
  return { ...base, annotationsOf: (jobId) => {
    const i = Number(jobId) - 90;
    if (i >= 0 && i < planBases.length) return planBases[i] === undefined ? [] : [plan(planBases[i])];
    return notesOf(jobId);
  } };
}

test("accept: a red group run on ANOTHER base does not taint a green same-base run (#5871)", () => {
  const v = decide(redOn([OLD, OLD], {}, [admission("success"), bless]));
  assert.equal(v.accept, true, v.why);
  assert.deepEqual(v.runs, ["300"]);
  // A branch-head red (base=none) is another pair too.
  assert.equal(decide(redOn(["none"])).accept, true);
  // Still-running on another base: no taint and nothing to wait for.
  const live = decide(redOn([OLD], { status: "in_progress", conclusion: null }));
  assert.equal(live.accept, true, live.why);
});

test("refuse: a red group run on the SAME base still taints beside a green one (#5871)", () => {
  const v = decide(redOn([BASE, BASE]));
  assert.equal(v.accept, false);
  assert.equal(v.why, tainted("run 299 (group ui) is completed/failure, attempt 1"));
  // One job on this base is enough: a mixed run is not "another base".
  assert.equal(decide(redOn([OLD, BASE])).accept, false);
  assert.equal(decide(redOn([OLD, "none"])).accept, false);
});

test("refuse: a red group run whose base cannot be read still taints (#5871)", () => {
  for (const bases of [[undefined], [OLD, undefined]]) {
    const v = decide(redOn(bases));
    assert.equal(v.accept, false, JSON.stringify(bases));
    assert.equal(v.why, tainted("run 299 (group ui) is completed/failure, attempt 1"));
  }
  // No readable jobs at all.
  const nojobs = decide(world({ extraRuns: [{ id: 299, path: GROUP_WORKFLOW_PATH, event: "workflow_dispatch", head_sha: HEAD, status: "completed", conclusion: "failure", run_attempt: 1, display_title: "browser group ui on cursor/x (llvmpipe)" }] }));
  assert.equal(nojobs.accept, false);
});

test("refuse: a non-green run whose group cannot be read refuses every dropped spec", () => {
  const odd = { id: 298, path: GROUP_WORKFLOW_PATH, event: "workflow_dispatch", head_sha: HEAD, status: "completed", conclusion: "failure", run_attempt: 1, display_title: "something else" };
  assert.equal(decide(world({ extraRuns: [odd] })).accept, false);
});

test("refuse: a flaky (retried) pass — the record must say APEX_FAIL_ON_FLAKY was on", () => {
  const v = decide(world({ rec1: { units: [UI], flaky: false } }));
  assert.equal(v.accept, false);
  assert.equal(v.why, none(UI, "job ui (1/2)'s record is gl=llvmpipe flaky=off group=ui"));
});

test("refuse: SwiftShader, not the default GL", () => {
  assert.equal(decide(world({ run: { display_title: "browser group ui on cursor/x (swiftshader)" } })).accept, false);
  assert.equal(decide(world({ rec1: { units: [UI], gl: "swiftshader" } })).accept, false);
});

test("refuse: another base (the deploy tip moved between the group run and this run), or a branch-head run", () => {
  const moved = decide(world({ rec1: { units: [UI], base: OLD } }));
  assert.equal(moved.accept, false);
  assert.equal(moved.why, none(UI, `it tested base ${OLD.slice(0, 12)}, this run tests ${BASE.slice(0, 12)}`));
  const branch = decide(world({ rec1: { units: [UI], base: "" } }));
  assert.equal(branch.accept, false);
  assert.equal(branch.why, none(UI, "it tested the branch head, not the PR merge ref (dispatch it with remote-group.mjs, which passes the PR)"));
  assert.equal(decide(world({ rec1: { units: [UI], head: OLD } })).accept, false, "a record of another head");
  // Option 2 (orchestrator A, 2026-11-11): same base as THIS run is the rule; the live tip is not read here.
  assert.equal(decide(world({ q: { tip: OLD } })).accept, true, "a tip that moved after both runs is the gate's retest row, not this");
});

test("refuse: an unreadable or missing record, a failed shard record, a red job, unreadable jobs", () => {
  assert.equal(decide(world({ notes: { 1: [{ title: GROUP_RECORD_TITLE, message: "garbage" }], 2: [] } })).accept, false);
  assert.equal(decide(world({ notes: { 1: [] } })).accept, false);
  const endOnly = { title: GROUP_RECORD_TITLE, message: groupRecordLine({ head: HEAD, base: BASE, gl: "llvmpipe", flaky: true, group: "ui", ok: true, units: [UI] }) };
  const noPlan = decide(world({ notes: { 1: [endOnly], 2: [] }, jobs: [{ id: 1, name: "ui (1/1)", conclusion: "success" }] }));
  assert.equal(noPlan.accept, false, "an end record without the plan record written before the specs ran");
  assert.equal(noPlan.why, none(UI, "job ui (1/1) left no readable apex-group-plan record (its plan, written before the specs ran)"));
  assert.equal(decide(world({ rec1: { units: [UI], ok: false } })).accept, false);
  assert.equal(decide(world({ jobs: [{ id: 1, name: "ui (1/2)", conclusion: "failure" }] })).accept, false);
  assert.equal(decide(world({ q: { jobsOf: () => null } })).accept, false);
  assert.equal(decide(world({ q: { runs: null } })).accept, false, "a runs lookup failure");
});

test("refuse: a second record of either kind (a spec or helper printed one), an end claim outside the plan, a plan outside the group", () => {
  const rec = (o) => groupRecordLine({ head: HEAD, base: BASE, gl: "llvmpipe", flaky: true, group: "ui", ok: true, units: [UI], ...o });
  const one = [{ id: 1, name: "ui (1/1)", conclusion: "success" }];
  const twoEnd = decide(world({ jobs: one, notes: { 1: [{ title: GROUP_PLAN_TITLE, message: rec() }, { title: GROUP_RECORD_TITLE, message: rec() }, { title: GROUP_RECORD_TITLE, message: rec() }] } }));
  assert.equal(twoEnd.accept, false);
  assert.equal(twoEnd.why, none(UI, "job ui (1/1) has 2 apex-group and 1 apex-group-plan records (something besides the shard steps printed one)"));
  const twoPlan = decide(world({ jobs: one, notes: { 1: [{ title: GROUP_PLAN_TITLE, message: rec() }, { title: GROUP_PLAN_TITLE, message: rec() }, { title: GROUP_RECORD_TITLE, message: rec() }] } }));
  assert.equal(twoPlan.accept, false);
  // The orchestrator's case: a run whose end annotation names a spec its plan did not contain.
  const claim = decide(world({ rec1: { units: [UI] }, plan1: { units: ["tests/specs/audio-smoke.spec.js"] } }));
  assert.equal(claim.accept, false);
  assert.equal(claim.why, none(UI, `job ui (1/2)'s end record claims ${UI}, which its plan did not contain`));
  // Review S1's fixture: a green `hooks` run whose records claim ui-scale ran. ui-scale is not in test:hooks.
  const hooks = decide(world({
    run: { display_title: "browser group hooks on cursor/x (llvmpipe)" }, jobs: [{ ...one[0], name: "hooks (1/1)" }],
    notes: { 1: [{ title: GROUP_PLAN_TITLE, message: rec({ group: "hooks" }) }, { title: GROUP_RECORD_TITLE, message: rec({ group: "hooks" }) }] },
  }));
  assert.equal(hooks.accept, false);
  assert.equal(hooks.why, none(UI, `job hooks (1/1)'s plan names ${UI}, which test:hooks does not contain`));
});

test("junit is the evidence: a file passes with a passed case and no failure; skipped-only or failed files do not", () => {
  const xml = `<testsuite><testcase classname="specs/ui-scale.spec.js" name="a"/><testcase classname="specs/ui-scale.spec.js" name="b"></testcase>
<testcase classname="specs/new-hooks.spec.js" name="c"><skipped/></testcase>
<testcase classname="specs/audio-smoke.spec.js" name="d"/><testcase classname="specs/audio-smoke.spec.js" name="e"><system-out>x</system-out><failure message="m"/></testcase></testsuite>`;
  assert.deepEqual([...passedSpecFiles(xml)], [UI]);
  assert.deepEqual([...passedSpecFiles("")], []);
});

test("a closing tag in Playwright output cannot turn a skipped spec into passing evidence", () => {
  const xml = `<testcase classname="${UI}"><system-out><![CDATA[</testcase>]]></system-out><skipped/></testcase>`;
  assert.deepEqual([...passedSpecFiles(xml)], []);
});

test("refuse: a run with no run_attempt is not read as attempt 1", () => {
  assert.equal(decide(world({ run: { run_attempt: undefined } })).accept, false);
});

test("refuse: a dropped spec the group run did not contain", () => {
  const v = decide(world({ q: { dropped: [UI, HOOKS], count: "2" } }));
  assert.equal(v.accept, false);
  assert.equal(v.why, none(HOOKS));
});

test("refuse: dropped names missing or not matching the plan's dropped count; bad shas", () => {
  assert.equal(decide(world({ q: { dropped: [] } })).accept, false);
  assert.equal(decide(world({ q: { count: "2" } })).accept, false);
  assert.equal(decide(world({ q: { count: "" } })).accept, false);
  assert.equal(decide(world({ q: { head: "" } })).accept, false);
  assert.equal(decide(world({ q: { base: "" } })).accept, false);
});

test("the record round-trips, and a malformed unit or field is unreadable", () => {
  const line = groupRecordLine({ head: HEAD, base: BASE, gl: "llvmpipe", flaky: true, group: "ui", ok: true, units: [UI, `${HOOKS}#2/3`] });
  assert.deepEqual(parseGroupRecord(line), { head: HEAD, base: BASE, gl: "llvmpipe", flaky: "fail", group: "ui", ok: true, units: [UI, `${HOOKS}#2/3`] });
  assert.equal(parseGroupRecord(line.replace(UI, "rm -rf /")), null);
  assert.equal(parseGroupRecord(line + " extra=1"), null);
  const count = groupRecordLine({ head: HEAD, base: BASE, gl: "llvmpipe", flaky: true, group: "ui", ok: true, countShard: "1/2", units: [`${UI}#1/2`] });
  assert.equal(parseGroupRecord(count).countShard, "1/2");
  assert.deepEqual(parseRunTitle("browser group ui on claude/a-b (llvmpipe)"), { group: "ui", gl: "llvmpipe" });
  assert.equal(covers([UI], UI), true);
  assert.equal(covers([`${UI}#1/1`], UI), true);
});

test("droppedSpecs names the four drop lists, sorted and unique", () => {
  const sel = { overBudgetSpecs: [{ file: UI }], unreachable: [{ file: HOOKS }], skipped: [{ file: UI }], unreadable: [] };
  assert.deepEqual(droppedSpecs(sel), [HOOKS, UI]);
  assert.deepEqual(droppedSpecs(null), []);
});

test("the shard step records what it ran: plain units, pieces, and every file's i/n in count mode", () => {
  const scripts = { "test:ui": `node tools/ci/run-playwright.mjs ${UI} tests/specs/audio-smoke.spec.js` };
  const plan = JSON.stringify({ matrix: [{ shard: 1, total: 2 }, { shard: 2, total: 2 }], shards: [[UI, { file: "tests/specs/audio-smoke.spec.js", shard: "1/2" }], [{ file: "tests/specs/audio-smoke.spec.js", shard: "2/2" }]] });
  assert.deepEqual(runShardArgs({ group: "ui", plan, shard: 1, total: 2 }, scripts).units, [UI, "tests/specs/audio-smoke.spec.js#1/2"]);
  assert.deepEqual(runShardArgs({ group: "ui", plan: "", shard: 2, total: 4 }, scripts).units, ["tests/specs/audio-smoke.spec.js#2/4", `${UI}#2/4`]);
  const withFlags = { "test:ui": `node tools/ci/run-playwright.mjs --project=webkit ${UI}` };
  const count = runShardArgs({ group: "ui", plan: "", shard: 1, total: 2 }, withFlags);
  assert.deepEqual(count.runs[0].units, [`${UI}#1/2`]);
});

test("the tested pair comes from the merge commit's parents, only on a PR merge ref", () => {
  const cat = `tree ${"d".repeat(40)}\nparent ${BASE}\nparent ${HEAD}\nauthor x\n`;
  assert.deepEqual(testedPair(cat, true), { base: BASE, head: HEAD });
  assert.deepEqual(testedPair(`tree x\nparent ${BASE}\n`, true), { base: "", head: "" }, "a merge ref with one parent is unreadable");
  assert.equal(testedPair(cat, false), null, "a branch head (even a sync merge commit) is never read as a PR pair");
});

test("remote-group passes `pr` only for exactly one open PR on a branch whose browser-group.yml takes it", () => {
  const yml = fs.readFileSync(".github/workflows/browser-group.yml", "utf8");
  const one = { json: [{ number: 5341 }] };
  assert.equal(prInput("b", { get: () => one, show: () => yml }), "5341");
  assert.equal(prInput("b", { get: () => one, show: () => yml.replace(/\n {6}pr:\n[\s\S]*?type: string\n/, "\n") }), "", "an old workflow: no pr input");
  assert.equal(prInput("b", { get: () => ({ json: [] }), show: () => yml }), "");
  assert.equal(prInput("b", { get: () => ({ error: "HTTP 500" }), show: () => yml }), "");
});

test("selected verdict: an accepted group run turns a ready drop green and names the run; nothing else does", () => {
  const base = { select: "success", selected: "success", guards: "success", dropped: "1", draft: "false", called: "false" };
  const ok = selectedGateVerdict({ ...base, groupAccept: "true", groupRuns: "300,301" });
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(ok.reason, "selected specs passed; the plan's 1 dropped spec(s) ran green in browser-group run(s) 300, 301 (same head, same base, attempt 1, llvmpipe)");
  // The whole red message: what counts, the command to run, and the draft-and-back flip.
  const red = (why = "") => `the plan dropped 1 routed spec(s) it could not afford (named in the 'Select specs for this change' log)${why ? `, and no separate run counts: ${why}` : ""}. `
    + "What counts: every dropped spec green in ONE browser-group run per group on this head and this base, first attempt, default GL — "
    + "`node tools/ci/remote-group.mjs <group>` on the pushed branch (it tests the PR's merge ref), BEFORE the ready flip (this job waits at most 7 min for one still running, then reds); "
    + "after a red like this one, run it, then flip the PR to draft and back to ready (a new ready run on the same head; never a re-run of this one). "
    + "A failed, cancelled, re-run or branch-head group run does not count, nor does one on another base than this run's (the deploy tip moved between them: run it again). Or split the change.";
  for (const g of [{}, { groupAccept: "false", groupWhy: "no green same-head run covers x" }, { groupAccept: "true", groupRuns: "" }, { groupAccept: "true", groupRuns: "300;x" }]) {
    const v = selectedGateVerdict({ ...base, ...g });
    assert.equal(v.ok, false, JSON.stringify(g));
    assert.equal(v.reason, red(g.groupWhy));
  }
  assert.equal(selectedGateVerdict({ ...base, groupAccept: "false", groupWhy: "why-text" }).reason, red("why-text"));
  assert.equal(selectedGateVerdict({ ...base, selected: "failure", groupAccept: "true", groupRuns: "300" }).ok, false, "a red leg is never cured by a group run");
  assert.equal(selectedGateVerdict({ ...base, dropped: "x", groupAccept: "true", groupRuns: "300" }).ok, false, "an unreadable count stays red");
});

test("ci.yml wires it: select names the drops, the verdict job asks only on a ready PR and can read runs and annotations", () => {
  const wf = parseYAML(ciWorkflow);
  const sel = wf.jobs.select;
  assert.equal(sel.outputs.dropped_specs, "${{ steps.dropped_names.outputs.dropped_specs }}");
  assert.ok(sel.steps.some((s) => s.id === "dropped_names" && /dropped-group-runs\.mjs --names/.test(s.run)));
  const v = wf.jobs["selected-verdict"];
  assert.deepEqual(v.permissions, { contents: "read", actions: "read", checks: "read" });
  const step = v.steps.find((s) => s.id === "group_runs");
  assert.ok(step, "the group-runs step");
  assert.equal(step.if, "${{ github.event_name == 'pull_request' && !github.event.pull_request.draft && inputs.concurrency_key == '' && needs.select.outputs.dropped != '0' }}", "a ready PR with a drop, nothing else");
  const verdictStep = v.steps.find((s) => s.name === "One answer for the change-aware gate");
  assert.equal(verdictStep.env.GROUP_ACCEPT, "${{ steps.group_runs.outputs.accept }}");
  assert.equal(verdictStep.env.GROUP_RUNS, "${{ steps.group_runs.outputs.runs }}");
  for (const s of v.steps.filter((x) => x.with?.["sparse-checkout"])) assert.equal(s.with["sparse-checkout"], "tools/ci\ntools/lib\ntests/specs\n", "globbed groups need tests/specs");
  const bg = parseYAML(fs.readFileSync(".github/workflows/browser-group.yml", "utf8"));
  assert.equal(bg.on.workflow_dispatch.inputs.pr.default, "");
  const steps = bg.jobs.group.steps;
  assert.equal(steps.find((s) => String(s.uses || "").startsWith("actions/checkout")).with.ref, "${{ inputs.pr != '' && format('refs/pull/{0}/merge', inputs.pr) || '' }}");
  for (const s of steps.filter((x) => /--run-shard/.test(x.run || ""))) assert.equal(s.env.APEX_FAIL_ON_FLAKY, 1);
});

test("the verdict job can run it: the file alone, no node_modules, no other repo file (run 43475135417 died on an import)", () => {
  // The selected-verdict job has no npm install and a sparse checkout. Outside the repo nothing resolves but node:
  // builtins, so any import this file grows fails here the way it failed there.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dropped-group-runs-"));
  try {
    fs.copyFileSync("tools/ci/dropped-group-runs.mjs", path.join(dir, "dropped-group-runs.mjs"));
    const r = spawnSync(process.execPath, ["dropped-group-runs.mjs"], {
      cwd: dir, encoding: "utf8",
      env: { PATH: process.env.PATH, GITHUB_REPOSITORY: "o/r", PR_HEAD_SHA: "not-a-sha", DROPPED: "1", DROPPED_SPECS: UI, CURRENT_BASE: BASE, WAIT_S: "0" },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.split("\n")[0], "accept=false");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("scriptSpecs + groupLine read a group exactly as select-specs' specsOf does, for every test:* script", () => {
  const scripts = JSON.parse(fs.readFileSync("package.json", "utf8")).scripts;
  const doc = JSON.parse(fs.readFileSync("tests/groups.json", "utf8"));
  const names = Object.keys(scripts).filter((n) => n.startsWith("test:"));
  assert.deepEqual(names.map((n) => scriptSpecs(groupLine(scripts[n], doc))), names.map((n) => specsOf([n], scripts)));
  assert.deepEqual(scriptSpecs(undefined), []);
  // #5427 moved the rosters out of package.json: a wrapper line is read through tests/groups.json, and one that
  // cannot be (no file, unknown group, a node group) throws, so main() answers "unknown contents", never "empty".
  const line = "node tools/ci/run-playwright.mjs --group test:ui";
  assert.equal(scripts["test:ui"], line);
  assert.equal(scriptSpecs(groupLine(line, doc)).includes(UI), true);
  assert.equal(groupLine("node --test a.test.mjs", doc), "node --test a.test.mjs");
  assert.equal(groupLine(line, { groups: { "test:ui": { kind: "browser", files: [UI, HOOKS] } } }), `${UI} ${HOOKS}`);
  for (const bad of [null, {}, { groups: {} }, { groups: { "test:ui": { kind: "node", files: ["x"] } } }, { groups: { "test:ui": { kind: "browser", files: [] } } }]) {
    assert.throws(() => groupLine(line, bad), { message: "no browser group test:ui in tests/groups.json" });
  }
});

// The job's real layout (ci.yml sparse-checkout, cone mode: the listed directories plus the files directly under
// their parents, so package.json and tests/groups.json are there; tools/gen, tests/helpers and node_modules are not).
test("in the verdict job's sparse layout every browser group resolves to the specs the selector reads (#5549)", () => {
  const scripts = JSON.parse(fs.readFileSync("package.json", "utf8")).scripts;
  const names = Object.keys(scripts).filter((n) => n.startsWith("test:") && specsOf([n], scripts).length > 0);
  assert.equal(names.includes("test:ui"), true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "verdict-sparse-"));
  try {
    for (const d of ["tools/ci", "tools/lib", "tests/specs"]) fs.cpSync(d, path.join(dir, d), { recursive: true });
    for (const f of ["package.json", "tests/groups.json"]) fs.copyFileSync(f, path.join(dir, f));
    const code = `import fs from "node:fs"; import { scriptSpecs, groupLine } from "./tools/ci/dropped-group-runs.mjs";
      const s = JSON.parse(fs.readFileSync("package.json", "utf8")).scripts, d = JSON.parse(fs.readFileSync("tests/groups.json", "utf8"));
      console.log(JSON.stringify(${JSON.stringify(names)}.map((n) => scriptSpecs(groupLine(s[n], d)))));`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), names.map((n) => specsOf([n], scripts)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
