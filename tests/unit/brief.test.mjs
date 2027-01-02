// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// @doc brief.mjs (retro 2026-11-25 item 10): render a worker brief from a spec with predicted human steps, lint a hand-written one, refuse a duplicate launch (PR 6349 was launched twice).
// Fleet roles (#7049, #6887 phases 2 + 5): skills name a role, never an env id; a literal id is refused; the rotation block parses and the reaper disables only stale triggers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { main, sendNotes, RELAUNCH_CAP, priorLaunches, relaunchRefusal, SENTINEL_STOP_AT, SENTINEL_STOP_MIN_K, SENTINEL_STOP_MAX_K, sentinelStopProblem, NO_MODEL, INHERITED_WHY, DOCS_MODEL_WHY, modelLine, isDocsPath, proposeModel, orchSessionLiterals, withHold, renderBrief, lintBrief, specProblems, predictSteps, duplicates, isLive, sessionTag, splitLaunch, DEFAULT_REPORT, ORCH_ADDRESS, MESSAGE_TARGET, NO_PARENT, messageTarget, withRenderFlags, ORCH_ISSUE, fetchBoardTexts, boardPrefetch, blockTriggers, fleetKept, REAP_SESSIONS, COUNT_FIRST,
  adoptLine, countFirstLine, scopePaths, COUNT_FIRST_GREP, COUNT_FIRST_MIXED,
  BRIEF_HEADER, FLEET_FIRST, briefHeader, accountNote, ATTENDED_HEADER, attendedBriefMayNameHatch, STEWARD_LINE, SURVEY_LINE, LEDGER_END, SHEPHERD_LINE, groomerScopeProblem, SENTINEL_LINE, SHIP_LINE, surveyLine, SURVEY_OUTPUT, WRITE_PROBE_LINE, isSurvey, isSentinel, isShepherd, roleTitle, specWarnings, parseAskAt, stampAskAt, mergedRefs, fetchMerged, refsIssue, resolveRecipient, briefLoadSkills, workerSkillLoadRefusal, workerSkillLoadProblems,
  REPO_URL, EXTRA_ALLOWED_TOOLS, launchArgs, sourceRevision, continueFetch, admitArg, admitRefusal, isIntakeTask, overrideCount, OVERRIDE_UNCOUNTED, attendedPaths, syncMessage, liveSync, watchLine, fallbackOrchestrator, roleEnv, modelOf, SYNC_TAG, STANDING_LINE, carveTests, expandOwned, carveRatchetProblem, fitStopAt, capRole, stopAtK, contextCaps, stopAtAdvice, zeroTurnLines, compactStopLive, COMPACT_STOP_MARK, COMPACT_STOP_HOOKS, HELPER_RULES, HELPER_RULES_LEAD } from "../../tools/ci/brief.mjs";
import { SYNC_VERDICTS } from "../../tools/ci/needs-sync.mjs";
import { loadRoles, pickAccount, resolveRole, findEnvLiterals, parseOrchestratorBlocks, newestBlock, routableBlocks, reapActs, isArchived, freshRootNeed, lineageLine, lineageSessions, anchorRows, FRESH_ROOT_AT, FLEET_PAGES, nextDepth, anchorIds, parseAnchor, fleetRef, fleetLoadLine, blockAccount, blockScope, scopeBlocks, blockLint, routinesArmed, ROUTINE_TRIGGERS } from "../../tools/ci/lib/roles.mjs";
import { blockFields } from "../../tools/ci/orch-successor.mjs";
import { launchableReady } from "../../tools/ci/ready-sweep.mjs";
import { ROOT } from "../helpers/root.mjs";
import { ADOPT_RE } from "../../tools/ci/lib/gh-rows.mjs";
import { specFromIssue, members, ownedLine, pathsIn, asPath, skillsIn, collides, mergeOrder, doneWhen, NO_OWNED, DEFAULT_STOP, launchTitle }
  from "../../tools/ci/lib/brief-from-issue.mjs";
import { isProtectedConfigPath } from "../../tools/ci/merge-gate.mjs";
import { main as main_post, readyBodyRefusal } from "../../tools/ci/gh-post.mjs";
import { ghComment, briefCommentBody, BRIEF_COMMENT_MARK, lintBlockText, countFirst, claimRefusal, specMember } from "../../tools/ci/brief.mjs";
// Hermetic: the block readers pick an account from APEX_ACCOUNT / APEX_ORCH_ENV (lib/roles.mjs blockScope), which an
// orchestrator container sets; the fixtures are the default account's. Each test file is its own process.
delete process.env.APEX_ACCOUNT;
delete process.env.APEX_ORCH_ENV;

const SPEC = {
  kind: "ISSUE", number: 6400, orchestrator: "session_017Yzwxzch8ixiVZuLUxQGt6", role: "worker", ask: "fix all of those", askAt: "2026-11-25 02:47Z",
  task: "the tip alarm posts tip-red on the Board", scope: "ONE PR, routine paths only",
  owned: ["tools/ci/tip-alarm.mjs", ".github/workflows/tip-alarm.yml", "tests/unit/tip-alarm.test.mjs"], forbidden: ["tools/ci/merge-gate.mjs"],
  stopAt: "start+150k", model: "inherited", tip: { state: "paused", sha: "c1e4f9590000", note: "commit locally; open the PR after my tip-green: message" },
};

/** The worker STOP AT render writes on this tree: the compaction form once the #13441 hooks read it, else start+100k. */
const WORKER_STOP = () => fitStopAt({ role: "worker", stopAt: "start+150k" }).stopAt;
const lineOf = (text, prefix) => String(text).split("\n").find((l) => l.startsWith(prefix));

// #7432 U3: a hunt or review brief opens with a count-shaped step (caller counts first); a worker brief does not.
test("render: hunters, reviewers, auditors, verifiers and read-only briefs get the caller-count first step", () => {
  const first = (over) => renderBrief({ ...SPEC, ...over }).split("\n").filter((l) => l.startsWith("FIRST STEP:"));
  const rows = [["worker", {}, 0], ["code-hunter", {}, 1], ["pr-reviewer", {}, 1], ["auditor", {}, 1], ["finding-verifier", {}, 1],
    ["planner", { readOnly: true, owned: [] }, 0], ["planner", { readOnly: true, owned: ["js/core/log.js"] }, 1],
    ["retro", { readOnly: true, owned: [] }, 0], ["groomer", { readOnly: true, owned: [] }, 0], ["triage", { readOnly: true, owned: [] }, 0]];
  assert.deepEqual(rows.map(([role, over]) => first({ role, ...over }).length), rows.map(([, , n]) => n));
  const JS = { owned: ["js/core/log.js"] };
  assert.deepEqual(first({ role: "code-hunter", ...JS }), [COUNT_FIRST], "a js/ scope counts with apex-lsp");
  const lines = renderBrief({ ...SPEC, role: "code-hunter", ...JS }).split("\n");
  const taskAt = lines.findIndex((l) => l.startsWith("TASK:"));
  assert.equal(lines[taskAt + 1], COUNT_FIRST, "right after TASK");
  assert.deepEqual(lintBrief(renderBrief({ ...SPEC, role: "code-hunter" })).missing ?? lintBrief(renderBrief({ ...SPEC, role: "code-hunter" })), lintBrief(renderBrief(SPEC)).missing ?? lintBrief(renderBrief(SPEC)));
});

test("render: every required line, the predicted config-ok, the tip state and the session tag; and it lints clean", () => {
  const b = renderBrief(SPEC);
  assert.equal(b.split("\n")[0], BRIEF_HEADER, "line 1 says what the message is");
  assert.equal(b.split("\n")[1], "ISSUE 6400 for the orchestrator (the session `node tools/ci/brief.mjs orchestrator` prints). Load skill `steward` (Skill tool) first; it and AGENTS.md bind; this brief adds only task facts.");
  assert.ok(!/session_/.test(b), "a rendered brief names no orchestrator session: it rotates (#8019 A1)");
  assert.equal(lineOf(b, "HUMAN STEPS:"), "HUMAN STEPS: config-ok (routine: tools/ci/tip-alarm.mjs, .github/workflows/tip-alarm.yml): the orchestrator adds it after reading the diff; send the head sha once pushed");
  assert.equal(lineOf(b, "TIP:"), "TIP: paused at c1e4f959 — commit locally; open the PR after my tip-green: message");
  assert.equal(lineOf(b, "STOP AT:"), `STOP AT: ${WORKER_STOP()}`, "#13310: start+150k (~255k) is fitted to the worker cap");
  assert.equal(lineOf(b, "ENV:"), undefined, "create_session metadata is not part of the sent text (#7472)");
  assert.equal(lineOf(b, "  env:"), `  env: worker ("${loadRoles().worker.name}") · permission_mode auto · tags ["apex:issue-6400"]`, "the role and its name, never the id");
  assert.equal(splitLaunch(b).launch.split("\n")[0], "LAUNCH: (create_session metadata; not part of the sent text)");
  assert.equal(splitLaunch(b).brief.split("\n").at(-1).split(":")[0], "MESSAGE ME ONLY WHEN", "a spec without the optional fields ends at MESSAGE ME ONLY WHEN");
  assert.equal(lineOf(b, "ASK"), `ASK (Bryce's words, 2026-11-25 02:47Z): "fix all of those"`);
  assert.deepEqual(lintBrief(b), []);
});

test("predictSteps: routine config → orchestrator config-ok, protected → propose, ratchet → ratchet-raise, plain code → none", () => {
  assert.deepEqual(predictSteps(["js/ui/hud.js", "docs/PHYSICS.md"]), []);
  assert.deepEqual(predictSteps(["tools/ci/ready-gate.mjs"]), ["PROTECTED (tools/ci/ready-gate.mjs): only Bryce's own config-ok tap covers it; propose the change instead of making it"]);
  assert.equal(predictSteps([".github/workflows/land.yml"])[0].split(" ")[0], "PROTECTED");
  // A hypothetical fragment name, built so docs-integrity's path scan sees no literal: a real one is deleted by the next fold.
  const frag = ["tests/data/ratchets.d", "claude--example-0000.json"].join("/");
  assert.deepEqual(predictSteps([frag]), [`ratchet-raise (${frag}): Bryce's own click; send the raise and its CEILING-HISTORY reason`]);
  assert.deepEqual(predictSteps(["./.github/workflows/ci.yml"]), ["config-ok (routine: .github/workflows/ci.yml): the orchestrator adds it after reading the diff; send the head sha once pushed"]);
  const b = renderBrief({ ...SPEC, humanSteps: ["config-ok: send me the head sha"] });
  assert.equal(b.split("config-ok").length - 1, 1, "a step the spec already names is not predicted twice");
});

test("predictSteps: a directory in OWNED is judged by its files (#12576)", () => {
  // The real tree: tools/ci/ holds merge-gate.mjs (PROTECTED), so a directory entry predicts Bryce's tap, not only a routine config-ok.
  const steps = predictSteps(["tools/ci/"]);
  const att = attendedPaths(["tools/ci/"]);
  assert.deepEqual(att.filter((f) => f === "tools/ci/merge-gate.mjs"), ["tools/ci/merge-gate.mjs"]);
  assert.equal(steps.find((x) => x.startsWith("PROTECTED (")), `PROTECTED (${att.join(", ")}): only Bryce's own config-ok tap covers it; propose the change instead of making it`);
  assert.ok(steps.some((x) => x.startsWith("config-ok (routine: tools/ci/)")), "the routine step names the entry, not every file");
  // Injected (hypothetical paths, joined so docs-integrity's path scan sees no literal): a directory with no protected
  // file stays routine; a wildcard expands; a new directory is itself.
  const dir = ["tools/ci", "x", ""].join("/"), file = `${dir}a.mjs`, glob = ["tools/ci", "*.mjs"].join("/"), jsDir = ["js", "newdir", ""].join("/");
  const ls = (e) => ({ [dir]: [file], [glob]: ["tools/ci/merge-gate.mjs"] }[e] || []);
  const expand = { ls, isDir: () => false };
  assert.deepEqual(predictSteps([dir], { expand }), [`config-ok (routine: ${dir}): the orchestrator adds it after reading the diff; send the head sha once pushed`]);
  assert.equal(predictSteps([glob], { expand }).at(-1), "PROTECTED (tools/ci/merge-gate.mjs): only Bryce's own config-ok tap covers it; propose the change instead of making it");
  assert.deepEqual(expandOwned([`./${jsDir}`, "js/ui/hud.js"], expand), [{ entry: jsDir, files: [jsDir] }, { entry: "js/ui/hud.js", files: ["js/ui/hud.js"] }]);
  // The full-file case is unchanged.
  assert.deepEqual(predictSteps(["tools/ci/ready-gate.mjs"]), ["PROTECTED (tools/ci/ready-gate.mjs): only Bryce's own config-ok tap covers it; propose the change instead of making it"]);
  // carveTests and carveRatchetProblem read a directory entry's files too.
  const ta = ["tests/unit", "a.test.mjs"].join("/"), tests = [{ file: ta, text: `import '../../${file}'` }, { file: ["tests/unit", "b.test.mjs"].join("/"), text: "nothing" }];
  assert.deepEqual(carveTests([dir], tests, expand), [ta]);
  assert.deepEqual(carveTests([file], tests, expand), [ta], "the file entry is unchanged");
  const carve = { carve: true, owned: [jsDir], scope: "No ratchet raise" };
  assert.notEqual((carveRatchetProblem(carve, () => false, expand) || "").indexOf(`adds ${jsDir}`), -1);
  assert.equal(carveRatchetProblem(carve, () => true, expand), null);
});

test("lint: a brief without STOP AT or the tip state is refused, line by line", () => {
  const b = renderBrief(SPEC);
  const strip = (re) => b.split("\n").filter((l) => !re.test(l)).join("\n");
  assert.deepEqual(lintBrief(strip(/^STOP AT:/)), ["STOP AT: start+<N>k or compaction <N> (context-cap.py reads these forms)"]);
  assert.deepEqual(lintBrief(strip(/^TIP:/)), ["TIP: green|red|paused (the deploy tip's state at launch)"]);
  assert.deepEqual(lintBrief(b.replace(/^STOP AT:.*$/m, "STOP AT: when done")), ["STOP AT: start+<N>k or compaction <N> (context-cap.py reads these forms)"], "the cap must be a number");
  assert.deepEqual(lintBrief(b.replace(/^TIP:.*$/m, "TIP: red")), ["TIP: a red or paused tip names what to do until it is green (`TIP: red — …`)"]);
  assert.deepEqual(lintBrief(b.replace(/^TIP:.*$/m, "TIP: green")), [], "a green tip needs no note");
  assert.equal(lintBrief("ISSUE 5 do the thing").length, 8);
});

test("spec problems are named before anything is printed", () => {
  assert.deepEqual(specProblems(SPEC), []);
  const p = specProblems({ ...SPEC, kind: "PR", stopAt: "150", tip: { state: "red" }, owned: [] });
  assert.deepEqual(p, ["kind must be one of ISSUE | CONTINUE PR | DEPLOY-RED | TASK | SYNC", 'stopAt must read "start+<N>k" (or "<N>k", or "compaction <N>")',
    "tip.note is required when the tip is not green (what to do until it is)", "owned must list the paths the worker may edit (owned: [] only with readOnly: true)"]);
});

test("duplicates: an open PR closing the issue, a live tagged or titled session; finished sessions and other numbers are not", () => {
  const pulls = [{ number: 6349, body: "Goal\n\nCloses #6300" }, { number: 7, body: "see #6300, refs #63001" }];
  assert.deepEqual(duplicates({ kind: "ISSUE", number: 6300, pulls }), ["open PR #6349 already closes issue #6300: launch CONTINUE PR 6349 (if its lease lapsed), not a second ISSUE 6300"]);
  assert.deepEqual(duplicates({ kind: "ISSUE", number: 63, pulls }), []);
  assert.equal(duplicates({ kind: "ISSUE", number: 6300, pulls: [{ number: 1, body: "Fixes brycejmurrin/f1-game#6300" }] }).length, 1);
  const sessions = [
    { id: "session_a", title: "worker", tags: [sessionTag("CONTINUE PR", 6349)], status_bucket: "working" },
    { id: "session_b", title: "CONTINUE PR 6349 for orchestrator x", tags: [], status_bucket: "blocked" },
    { id: "session_c", title: "CONTINUE PR 6349", tags: [], status_bucket: "completed" },
    { id: "session_d", title: "CONTINUE PR 63490", tags: [], status_bucket: "working" },
  ];
  const d = duplicates({ kind: "CONTINUE PR", number: 6349, sessions });
  assert.deepEqual(d, ["live session session_a (working) is already on CONTINUE PR 6349 (tag apex:pr-6349): message it instead of launching",
    "live session session_b (blocked) is already on CONTINUE PR 6349 (title): message it instead of launching"]);
  assert.equal(isLive({ status: "archived" }), false);
  assert.equal(isLive({ status: "running" }), true);
});

test("duplicates recognizes provider and short buckets for the same live session", () => {
  const worker = { id: "session_worker", tags: [sessionTag("ISSUE", 6400)] };
  const count = (status_bucket, extra = {}) => duplicates({
    kind: "ISSUE", number: 6400, sessions: [{ ...worker, status_bucket, ...extra }],
  }).length;
  for (const bucket of ["working", "blocked", "review_ready"]) {
    assert.equal(count(bucket), 1, bucket);
    assert.equal(count(`SESSION_STATUS_BUCKET_${bucket.toUpperCase()}`), 1, bucket);
  }
  for (const bucket of ["archived", "completed", "failed"]) {
    assert.equal(count(bucket), 0, bucket);
    assert.equal(count(`SESSION_STATUS_BUCKET_${bucket.toUpperCase()}`), 0, bucket);
  }
  assert.equal(count("SESSION_STATUS_BUCKET_WORKING", { archived: true }), 0);
  assert.equal(count("", { status: "running" }), 1);
  assert.equal(count("", { status: "completed" }), 0);
});

test("brief duplicates and ready-sweep agree on closing declarations", () => {
  const issue = { number: 6400, labels: ["ready"] };
  const cases = [
    ["Closes #6400", true],
    ["Closes brycejmurrin/f1-game#6400", true],
    ["Closes https://github.com/brycejmurrin/f1-game/issues/6400", true],
    ["Closes another/project#6400", false],
    ["Closes https://github.com/another/project/issues/6400", false],
    ["Example: `Closes #6400`", false],
    ["```md\nCloses #6400\n```", false],
    ["<!-- Closes #6400 -->", false],
  ];
  for (const [body, closes] of cases) {
    const pulls = [{ number: 6349, body }];
    assert.equal(duplicates({ kind: "ISSUE", number: issue.number, pulls }).length, Number(closes), body);
    assert.deepEqual(launchableReady([issue], pulls), closes ? [] : [issue], body);
  }
});

test("main: render refuses a duplicate launch, dup and lint exit codes, a missing sessions file warns", () => {
  const files = { "spec.json": JSON.stringify(SPEC), "brief.txt": renderBrief(SPEC), "s.json": JSON.stringify({ data: [{ id: "session_x", tags: ["apex:issue-6400"], status_bucket: "working" }] }) };
  const read = (f) => { if (!(f in files)) throw new Error(`ENOENT ${f}`); return files[f]; };
  const run = (argv, pulls = []) => { const out = []; const rc = main(argv, { log: (l) => out.push(l), read, listOpen: () => ({ json: pulls }), api: NO_MERGED_API, readHold: () => null }); return [rc, out.join("\n")]; };
  let [rc, out] = run(["render", "--spec", "spec.json"]);
  assert.equal(rc, 0, out);
  assert.equal(out.split("\n")[0], "warning: no --sessions file: live sessions NOT checked (save list_sessions {mine:true} and pass it)");
  assert.equal(lineOf(out, "STOP AT:"), `STOP AT: ${WORKER_STOP()}`);
  [rc, out] = run(["render", "--spec", "spec.json"], [{ number: 9, body: "Closes https://github.com/brycejmurrin/f1-game/issues/6400" }]);
  assert.equal(rc, 1);
  assert.equal(out.split("\n").at(-1), "= brief duplicate — ISSUE 6400: 1 already on it; do not launch");
  assert.equal(lineOf(out, "STOP AT:"), undefined, "a refused launch prints no brief");
  assert.equal(run(["render", "--spec", "spec.json", "--no-dup"], [{ number: 9, body: "Closes #6400" }])[0], 0, "--no-dup skips the check");
  assert.equal(run(["lint", "brief.txt"])[0], 0);
  files["bad.txt"] = files["brief.txt"].replace(/^STOP AT:.*\n/m, "");
  [rc, out] = run(["lint", "bad.txt"]);
  assert.equal(rc, 1);
  assert.equal(out.split("\n")[0], "missing: STOP AT: start+<N>k or compaction <N> (context-cap.py reads these forms)");
  assert.equal(run(["dup", "--issue", "6400"])[0], 0);
  assert.equal(run(["dup", "--pr", "x"])[0], 2);
  assert.equal(main(["dup", "--issue", "1"], { log: () => {}, listOpen: () => ({ error: "HTTP 401" }) }), 3);
  assert.equal(run([])[0], 2);
});

// ── every launch kind, one template, one report cadence (#7472, hunt #7471 rows 1-5) ──
const KIND_SPECS = {
  "ISSUE": { ...SPEC },
  "CONTINUE PR": { ...SPEC, kind: "CONTINUE PR", number: 6349 },
  "DEPLOY-RED": { ...SPEC, kind: "DEPLOY-RED", number: 19876543210, tip: { state: "red", note: "fix the red on a PR; never push the deploy branch" } },
  "TASK": { ...SPEC, kind: "TASK", number: undefined, slug: "hunt-orchestration", owned: [], readOnly: true, role: "hunter",
    state: "head 939a225c at 03:00Z; no open PR on tools/ci", stopAndTell: "a finding needs a browser: tag it, change nothing", subagents: "prior-art-scout, code-hunter per slice, finding-verifier" },
};

test("every launch kind renders, tags itself, and its sent text (minus LAUNCH:) lints clean; the old ENV: line is not required", () => {
  const tags = { "ISSUE": "apex:issue-6400", "CONTINUE PR": "apex:pr-6349", "DEPLOY-RED": "apex:deploy-red-19876543210", "TASK": "apex:task-hunt-orchestration" };
  for (const [kind, spec] of Object.entries(KIND_SPECS)) {
    assert.deepEqual(specProblems(spec), [], kind);
    const { brief, launch } = splitLaunch(renderBrief(spec));
    assert.equal(brief.split("\n")[0], kind === "TASK" ? `${BRIEF_HEADER} ${FLEET_FIRST}` : BRIEF_HEADER, kind);
    assert.equal(brief.split("\n")[1], `${kind} ${kind === "TASK" ? "hunt-orchestration" : spec.number} for the orchestrator (${ORCH_ADDRESS}). ${kind === "TASK" ? surveyLine(spec) : STEWARD_LINE}`);
    assert.deepEqual(lintBrief(brief), [], kind);
    assert.equal(launch.split("\n")[1], `  env: worker ("${loadRoles().worker.name}") · permission_mode auto · tags ["${tags[kind]}"]`, kind);
    assert.equal(sessionTag(kind, kind === "TASK" ? spec.slug : spec.number), tags[kind]);
  }
  const t = renderBrief(KIND_SPECS.TASK).split("\n");
  assert.equal(lineOf(t.join("\n"), "OWNED:"), "OWNED: none");
  assert.deepEqual(t.filter((l) => /^(EVIDENCE|STATE|STOP AND TELL ME|SCOPE):/.test(l)).map((l) => l.split(":")[0]), ["STATE", "STOP AND TELL ME", "SCOPE"], "the optional fields print before SCOPE");
  assert.equal(lineOf(splitLaunch(t.join("\n")).brief, "SUBAGENTS:"), "SUBAGENTS: prior-art-scout, code-hunter per slice, finding-verifier");
  assert.deepEqual(specProblems({ ...KIND_SPECS.TASK, readOnly: false }), ["owned must list the paths the worker may edit (owned: [] only with readOnly: true)"]);
  assert.deepEqual(specProblems({ ...SPEC, owned: [] }), ["owned must list the paths the worker may edit (owned: [] only with readOnly: true)"], "owned: [] without readOnly is still refused");
  assert.deepEqual(specProblems({ ...KIND_SPECS.TASK, slug: "Hunt Orch" }), ["a TASK needs a slug ([a-z0-9-]+) in slug or number"]);
  assert.deepEqual(lintBrief(renderBrief(SPEC).replace(/^HUMAN STEPS:/m, "HUMAN STEPS ARRANGED:")), [], "a brief as hand-sent (HUMAN STEPS ARRANGED) lints clean");
});

test("dup: a TASK is checked by tag and title only (no PR scan); DEPLOY-RED by its run id", () => {
  const sessions = [
    { id: "s1", title: "TASK hunt-orchestration for orchestrator x", tags: [], status_bucket: "working" },
    { id: "s2", title: "TASK hunt-orchestration-2", tags: [], status_bucket: "working" },
    { id: "s3", title: "w", tags: ["apex:deploy-red-555"], status_bucket: "working" },
  ];
  assert.deepEqual(duplicates({ kind: "TASK", number: "hunt-orchestration", pulls: [{ number: 1, body: "Closes #1" }], sessions }),
    ["live session s1 (working) is already on TASK hunt-orchestration (title): message it instead of launching"]);
  assert.deepEqual(duplicates({ kind: "DEPLOY-RED", number: 555, sessions }), ["live session s3 (working) is already on DEPLOY-RED 555 (tag apex:deploy-red-555): message it instead of launching"]);
  const run = (argv) => main(argv, { log: () => {}, listOpen: () => ({ json: [] }), readHold: () => null });
  assert.equal(run(["dup", "--task", "hunt-orchestration"]), 0);
  assert.equal(run(["dup", "--task", "Bad Slug"]), 2);
  assert.equal(run(["dup", "--deploy-red", "19876543210"]), 0);
});

test("the documented brief template is the tool's output: its fence lints clean with a real address", () => {
  const doc = read(".claude/skills/dispatcher/references/orchestrator-brief.md");
  const fence = /## The brief[\s\S]*?```text\n([\s\S]*?)```/.exec(doc)[1];
  const text = fence.replace("<ISSUE n | CONTINUE PR n | DEPLOY-RED run-id | TASK slug>", "ISSUE 12");
  assert.notEqual(text, fence, "the fence's address placeholder");
  assert.deepEqual(lintBrief(text), []);
  const order = (t) => t.split("\n").map((l) => (/^([A-Z][A-Z ]+?)(?: \(|:)/.exec(l) || [])[1]).filter(Boolean);
  const full = { ...KIND_SPECS.TASK, ask: "a", askAt: "t", evidence: "e", profile: "p", skills: ["s"], model: "sonnet", modelWhy: "w" };
  assert.equal(text.split("\n")[0], BRIEF_HEADER, "the fence opens with the tool's line 1");
  assert.deepEqual(order(splitLaunch(text).brief), order(splitLaunch(renderBrief(full)).brief), "the fence is in the tool's line order");
  assert.equal(splitLaunch(text).launch.split("\n")[0], "LAUNCH: (create_session metadata; not part of the sent text)", "the fence shows the LAUNCH: block the tool prints");
  assert.deepEqual(fence.match(/\[\d+\]/g), ["[16]", "[6]", "[8]"], "the rank cites are kept");
});

test("report cadence: the default MESSAGE moments never ask for a merge; worker-prompt defers to the brief", () => {
  assert.deepEqual([...DEFAULT_REPORT], ["blocked", "refused (facts only)", "a decision is needed", "land added (PR open; GitHub merges)", "handing off"], "no \"merged\" moment: a worker ends at land");
  assert.equal(lineOf(renderBrief(SPEC), "MESSAGE ME ONLY WHEN:"), `MESSAGE ME ONLY WHEN: ${DEFAULT_REPORT.join(", ")} (send_message to ${MESSAGE_TARGET}; ${NO_PARENT})`);
  assert.equal(lineOf(renderBrief({ ...SPEC, report: ["red tip"] }), "MESSAGE ME ONLY WHEN:"), `MESSAGE ME ONLY WHEN: red tip (send_message to ${MESSAGE_TARGET}; ${NO_PARENT})`, "an explicit report list still wins");
  const wp = read("tools/ci/worker-prompt.md");
  assert.ok(!/at every\s+push/.test(wp), "worker-prompt has no 'at every push' report cadence");
});

test("render: the sent brief pastes each named subagent card's first report row once", () => {
  const subagents = "`pr-reviewer`, surface-reviewer, worker, physics-contract-auditor, Explore, general-purpose, pr-reviewer again";
  const { brief, launch } = splitLaunch(renderBrief({ ...SPEC, subagents }));
  const lines = brief.split("\n");
  assert.deepEqual(lines.slice(lines.indexOf(`SUBAGENTS: ${subagents}`) + 1), [
    "  pr-reviewer — paste this first report row into its spawn prompt: REVIEW #<pr> @ <head sha> · files <n> · routed: <groups>; specs <k>",
    "  surface-reviewer — paste this first report row into its spawn prompt: VERDICT OK|FIX — <why> | report: <path>",
    "  worker — paste this first report row into its spawn prompt: WORKER <name>: DONE | PARTIAL | BLOCKED",
    '  physics-contract-auditor — paste this first report row into its spawn prompt: SITE  file:line  symbol  column:AI-only|assist-gated|broadcast-only|surface|BLOCKER|unverified  in-table:yes|no  why: "<one clause under 140 chars>"',
  ]);
  assert.doesNotMatch(launch, /first report row/);
  assert.deepEqual(lintBrief(brief), []);
  const uncarded = "general-purpose, Explore";
  assert.ok(splitLaunch(renderBrief({ ...SPEC, subagents: uncarded })).brief.endsWith(`\nSUBAGENTS: ${uncarded}`));
  const annotated = renderBrief({ ...SPEC, subagents: "session-reader (worker status, then `finding-verifier`)" });
  assert.deepEqual(annotated.split("\n").filter((line) => line.includes("first report row")).map((line) => line.trim().split(" — ")[0]), ["session-reader", "finding-verifier"]);
});

test("#16121: a brief with helpers prints the three helper rules, and the hooks allow each form they name", () => {
  const lines = splitLaunch(renderBrief(KIND_SPECS.TASK)).brief.split("\n");
  const at = lines.indexOf(HELPER_RULES_LEAD);
  assert.deepEqual(lines.slice(at + 1, at + 5), [...HELPER_RULES.map((r) => `  ${r}`), lineOf(lines.join("\n"), "SUBAGENTS:")], "the three rules, right above the helpers");
  assert.deepEqual(lintBrief(lines.join("\n")), []);
  assert.equal(renderBrief(SPEC).split("\n").indexOf(HELPER_RULES_LEAD), -1, "no helpers named, no rules");

  const hook = (file, command) => spawnSync("python3", [file], { cwd: ROOT, encoding: "utf8",
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, agent_id: "a1", agent_type: "session-reader" }) }).status;
  const both = (c) => [hook(".claude/hooks/readonly_bash.py", c), hook(".claude/hooks/bash-guard.py", c)];
  // The commands come from the rules' own text, so a rule that names a refused form fails here.
  const code = (rule, i) => [...rule.matchAll(/`([^`]+)`/g)][i][1].replace("<dir>", "pages").replace("<file>", "a.json");
  const [write, marker, loops] = HELPER_RULES;
  assert.deepEqual(both(`${code(write, 0)} /x/tool-results/a.txt scratch/pages/a.txt`), [2, 2], "cp");
  assert.deepEqual(both(`${code(write, 1)} scratch/pages/a.txt scratch/pages/b.txt`)[0], 2, "mv");
  assert.deepEqual(both(code(write, 2)), [0, 0], "mkdir");
  assert.deepEqual(both(`${code(write, 3)}\n{}\nEOF`), [0, 0], "the heredoc");
  assert.deepEqual([both(`${code(marker, 0)}\n${code(marker, 1)} "1"`), both(`${code(marker, 0)}\n${code(marker, 2)} tests/unit/brief.test.mjs`)], [[0, 0], [0, 0]], "node -e and node --test run (#16676)");
  assert.equal(both(`${code(marker, 0)}\nnode scratch/pages/x.mjs`)[0], 2, "a saved script does not");
  const run = "node tools/ci/session-transcript.mjs /x/tool-results/a.txt --digest";
  assert.equal(both(run)[1], 2, "no marker");
  assert.deepEqual(both(`${code(marker, 0)}\n${run}`), [0, 0], "the marker line, then the command");
  assert.equal(both(`${code(loops, 1)} test -f scratch/x; do ${code(loops, 0)} 5; done`)[1], 2, "a wait loop");
});

test("#16121: the session-reader card names no copy step, and rotation.md's example block carries a goal: line", () => {
  assert.match(read(".claude/agents/session-reader.md").replace(/\s+/g, " "), /Never copy a page the harness already saved: pass its `tool-results\/\*\.txt` path as it is/);
  assert.equal(typeof blockFields(read(".claude/skills/dispatcher/references/rotation.md")).goal, "string");
});

test("#16676 m3: a rendered brief says how a helper runs code, which model it gets, and never to chain a wait after an edit", () => {
  const lines = splitLaunch(renderBrief(KIND_SPECS.TASK)).brief.split("\n");
  const has = (re) => lines.filter((l) => re.test(l)).length;
  assert.equal(has(/read-only helper runs code inline with `node -e` or `node --test`, never a script saved in scratch\//), 1);
  assert.equal(has(/^HELPER MODEL: an agent card's own `model:` stays; pass another only when the ASK names it\.$/), 1);
  assert.equal(has(/^WAITS: never chain a wait after an edit/), 1);
  assert.equal(HELPER_RULES.length, 3, "HELPER_RULES_LEAD says three");
  const plain = renderBrief(SPEC);
  assert.deepEqual([/^HELPER MODEL:/m.test(plain), /^WAITS:/m.test(plain)], [false, true], "no helpers named: the wait line only");
});

// ── launch provenance and lint (131 launches measured 2026-12-03) ──
// The GitHub reads `dup --issue` makes, answered from fixtures: no test here touches the network.
const mergedApi = (pulls, created_at = "2026-12-01T00:00:00Z", calls = []) => (p) => {
  calls.push(p);
  if (/^issues\/\d+$/.test(p)) return { json: { created_at } };
  if (/^issues\/\d+\/comments\?/.test(p)) return { json: [] };
  if (p.startsWith("pulls?state=closed")) return { json: p.endsWith("page=1") ? pulls : [] };
  return { error: `unexpected ${p}` };
};
const NO_MERGED_API = mergedApi([]);
const NOW = Date.parse("2026-12-03T12:00:00Z");

test("line 1 is the fixed provenance sentence, at most 240 chars: the task, the harness label, authority from OWNED/FORBIDDEN and GitHub", () => {
  assert.ok(BRIEF_HEADER.length <= 240, `${BRIEF_HEADER.length} chars`);
  assert.equal(BRIEF_HEADER, "This message is your launch brief from the orchestrator session: the task to do now (the harness may label it an automated notification). Authority is the OWNED/FORBIDDEN lines and GitHub state; the ASK quote is context.");
  const lines = renderBrief(SPEC).split("\n");
  assert.equal(lines[0], BRIEF_HEADER, "one line, before ROLE and ASK");
  assert.equal(lines.filter((l) => l === BRIEF_HEADER).length, 1);
});

test("a read-only TASK and the sentinel get the survey output rule, never `load skill steward`; ISSUE, CONTINUE PR and DEPLOY-RED keep it", () => {
  const second = (spec) => renderBrief(spec).split("\n")[1];
  for (const role of ["auditor", "hunter", "planner", "triage", "groomer", "retro"]) {
    const b = renderBrief({ ...KIND_SPECS.TASK, role });
    assert.deepEqual(b.split("\n").filter((l) => l.split("skill `steward`").length > 1), [], `${role}: no line tells it to load steward`);
    const want = role === "hunter" || role === "planner" ? fleetLoadLine(role, `, ${SURVEY_OUTPUT}`) : role === "groomer" || role === "retro" ? fleetLoadLine(role) : SURVEY_LINE;
    assert.equal(second({ ...KIND_SPECS.TASK, role }), `TASK hunt-orchestration for the orchestrator (${ORCH_ADDRESS}). ${want}`);
  }
  assert.equal(surveyLine({ role: "hunter" }), "Load skill `fleet` (Skill tool) first, then read its references/hunter.md and follow it, with the output rule `.claude/skills/steward/references/labels.md` §Hunt and survey output unless this brief names another output; they and AGENTS.md bind; this brief adds only per-launch facts.");
  assert.equal(surveyLine({ role: "auditor" }), SURVEY_LINE);
  assert.equal(surveyLine({ role: "groomer" }), "Load skill `fleet` (Skill tool) first, then read its references/groomer.md and follow it; they and AGENTS.md bind; this brief adds only per-launch facts.", "#12728: the groomer's page names its output");
  assert.equal(SURVEY_LINE, "Output rule: `.claude/skills/steward/references/labels.md` §Hunt and survey output, unless this brief names another output; AGENTS.md binds; this brief adds only task facts.");
  assert.equal(second({ ...SPEC, role: "PR sentinel" }), `ISSUE 6400 for the orchestrator (${ORCH_ADDRESS}). ${SENTINEL_LINE}`, "the sentinel role, whatever its kind");
  for (const kind of ["ISSUE", "CONTINUE PR", "DEPLOY-RED"]) assert.ok(second(KIND_SPECS[kind]).endsWith(STEWARD_LINE), kind);
  const editing = { ...KIND_SPECS.TASK, readOnly: false, owned: ["docs/PHYSICS.md"] };
  assert.equal(isSurvey(editing), false);
  assert.ok(second(editing).endsWith(STEWARD_LINE), "a TASK that edits owns a PR: it keeps steward");
});

test("a hunter or planner brief ends with the 3-line ledger line; a worker brief does not", () => {
  assert.equal(LEDGER_END, "Finish with a message of at most 3 lines and put the detail in the ledger comment.");
  assert.ok(LEDGER_END.split("\n").length <= 3, "the end line is at most 3 lines");
  for (const role of ["hunter", "planner", "auditor", "triage"]) {
    const brief = splitLaunch(renderBrief({ ...KIND_SPECS.TASK, role, subagents: role === "hunter" ? KIND_SPECS.TASK.subagents : undefined })).brief;
    assert.equal(brief.trimEnd().split("\n").at(-1), LEDGER_END, role);
  }
  const worker = splitLaunch(renderBrief(SPEC)).brief;
  assert.equal(worker.split("\n").includes(LEDGER_END), false);
  const sentinel = { ...KIND_SPECS.TASK, slug: "pr-sentinel", role: "pr-sentinel" };
  assert.equal(isSurvey(sentinel), true);
  assert.equal(splitLaunch(renderBrief(sentinel)).brief.split("\n").includes(LEDGER_END), false, "the sentinel does not write a staging ledger");
});

test("skills: a SKILLS line right after the address line; PROFILE stays the settings export and a skill name there warns", () => {
  const lines = renderBrief({ ...SPEC, skills: ["tune-physics", "agent-view"] }).split("\n");
  assert.equal(lines[2], "SKILLS: load skill `tune-physics`, then skill `agent-view`, before the first edit");
  assert.equal(lines[3], "", "then the blank line and ROLE");
  assert.equal(renderBrief({ ...SPEC, skills: ["css-play"] }).split("\n")[2], "SKILLS: load skill `css-play`, before the first edit");
  assert.equal(lineOf(renderBrief(SPEC), "SKILLS:"), undefined, "no skills, no line");
  assert.equal(lineOf(renderBrief({ ...SPEC, skills: [] }), "SKILLS:"), undefined);
  assert.deepEqual(lintBrief(renderBrief({ ...SPEC, skills: ["tune-physics"] })), []);
  assert.deepEqual(specProblems({ ...SPEC, skills: "tune-physics" }), ['skills must be a list of strings (got string "tune-physics"); e.g. "skills": ["…"]']);
  assert.deepEqual(specProblems({ ...SPEC, skills: ["Tune Physics"] }), ['skills must be skill names ("Tune Physics"): e.g. "skills": ["tune-physics"]']);
  const names = ["tune-physics", "css-play", "steward"];
  assert.deepEqual(specWarnings({ profile: "tune-physics" }, names), ['profile names a skill (tune-physics): PROFILE is the phone settings export; use `skills`: ["tune-physics"]']);
  assert.deepEqual(specWarnings({ profile: "skill `css-play`, then steward" }, names).length, 1);
  assert.deepEqual(specWarnings({ profile: "newest tests/data/settings-live-export-2026-11-26.json, dated 2026-11-26" }, names), []);
  assert.deepEqual(specWarnings({}, names), []);
  assert.equal(specWarnings({ profile: "steward" }).length, 1, "the default list is the directories under .claude/skills");
  assert.deepEqual(specProblems({ ...SPEC, profile: "tune-physics" }), [], "a warning, never a refusal");
  const out = [];
  const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold"], { log: (l) => out.push(l), read: () => JSON.stringify({ ...SPEC, profile: "steward" }), now: () => NOW });
  assert.equal(rc, 0, out.join("\n"));
  assert.equal(out[0], 'warning: profile names a skill (steward): PROFILE is the phone settings export; use `skills`: ["steward"]');
  assert.equal(lineOf(out.join("\n"), "PROFILE:"), "PROFILE: steward", "printed as given");
});

test("skillOverrides: lint and spec refuse telling a worker to load user-invocable-only or off skills (#13538)", () => {
  const overrides = { "claude-api": "user-invocable-only", init: "off", steward: "on", dispatcher: "name-only" };
  const refusalUi = workerSkillLoadRefusal("claude-api", "user-invocable-only");
  assert.deepEqual({
    parsed: briefLoadSkills("load skill claude-api\nSKILLS: load skill `tune-physics`, then skill `init`"),
    noRefOnStanding: briefLoadSkills(STANDING_LINE),
    blocked: workerSkillLoadProblems("SKILLS: load skill `claude-api`, before the first edit", overrides),
    allowed: workerSkillLoadProblems("SKILLS: load skill `tune-physics`", overrides),
    nameOnly: workerSkillLoadProblems("SKILLS: load skill `dispatcher`", overrides),
    lintOk: lintBrief(renderBrief({ ...SPEC, skills: ["tune-physics"] })),
    lintBad: lintBrief(renderBrief({ ...SPEC, skills: ["claude-api"] })),
    specBad: specProblems({ ...SPEC, skills: ["claude-api"] }),
    specOff: specProblems({ ...SPEC, skills: ["init"] }),
  }, {
    parsed: ["claude-api", "tune-physics", "init"],
    noRefOnStanding: [],
    blocked: [refusalUi],
    allowed: [],
    nameOnly: [],
    lintOk: [],
    lintBad: [refusalUi],
    specBad: [refusalUi],
    specOff: [workerSkillLoadRefusal("init", "off")],
  });
  const out = [];
  assert.deepEqual([
    main(["render", "--spec", "s", "--no-dup", "--no-hold"], {
      log: (l) => out.push(l),
      read: () => JSON.stringify({ ...SPEC, skills: ["claude-api"] }),
      now: () => Date.now(),
    }),
    out.some((l) => l.includes("spec-refused")),
  ], [1, true]);
});

test("askAt: more than 60 s past the injected clock is refused, in a spec and in a written brief; an unreadable time is not judged", () => {
  const future = 'askAt is in the future: stamp it with date -u (got "2026-12-03 12:02Z"; or askAt: "now")';
  assert.deepEqual(specProblems({ ...SPEC, askAt: "2026-12-03 12:02Z" }, undefined, { now: NOW }), [future]);
  assert.deepEqual(specProblems({ ...SPEC, askAt: "2026-12-03 12:01Z" }, undefined, { now: NOW }), [], "60 s of skew passes");
  assert.deepEqual(specProblems({ ...SPEC, askAt: "2026-12-03T11:59:00Z" }, undefined, { now: NOW }), []);
  assert.equal(specProblems({ ...SPEC, askAt: "2026-12-03T04:30:00-08:00" }, undefined, { now: NOW }).length, 1, "an offset is read (12:30Z)");
  assert.equal(specProblems({ ...SPEC, askAt: "2026-12-04" }, undefined, { now: NOW }).length, 1, "a bare date is its 00:00Z");
  for (const loose of ["now", "~00:35Z", "this morning", undefined]) assert.deepEqual(specProblems({ ...SPEC, askAt: loose }, undefined, { now: NOW }), [], String(loose));
  assert.equal(parseAskAt("2026-11-25 02:47Z"), Date.parse("2026-11-25T02:47:00Z"));
  assert.equal(parseAskAt("2026-11-25 2:47"), Date.parse("2026-11-25T02:47:00Z"), "no zone reads as UTC");
  assert.ok(Number.isNaN(parseAskAt("now")));
  const b = renderBrief({ ...SPEC, askAt: "2026-12-03 12:02Z" });
  assert.deepEqual(lintBrief(b, { now: NOW }), [`no future ASK time: ${future}`]);
  assert.deepEqual(lintBrief(b, { now: NOW + 120_000 }), []);
  const files = { s: JSON.stringify({ ...SPEC, askAt: "2026-12-03 12:02Z" }), b };
  const run = (argv) => { const out = []; const rc = main(argv, { log: (l) => out.push(l), read: (f) => files[f], now: () => NOW }); return [rc, out]; };
  assert.deepEqual(run(["render", "--spec", "s", "--no-dup", "--no-hold"]), [1, [`spec: ${future}`, "= brief spec-refused — 1 problem(s)"]]);
  assert.equal(run(["lint", "b"])[0], 1, "main passes its clock to lint");
});

test("render never invents an ASK time: none stays none, and only askAt: \"now\" is stamped from the clock", () => {
  assert.equal(lineOf(renderBrief({ ...SPEC, askAt: undefined }), "ASK"), `ASK (Bryce's words): "fix all of those"`);
  assert.deepEqual(stampAskAt({ askAt: "now" }, NOW), { askAt: "2026-12-03 12:00Z" });
  const given = { askAt: "2026-11-25 02:47Z" }, none = { ask: "x" };
  assert.equal(stampAskAt(given, NOW), given);
  assert.equal(stampAskAt(none, NOW), none);
  const render = (spec) => { const out = []; const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold"], { log: (l) => out.push(l), read: () => JSON.stringify(spec), now: () => NOW }); return [rc, lineOf(out.join("\n"), "ASK")]; };
  assert.deepEqual(render({ ...SPEC, askAt: "now" }), [0, `ASK (Bryce's words, 2026-12-03 12:00Z): "fix all of those"`]);
  assert.deepEqual(render({ ...SPEC, askAt: undefined }), [0, `ASK (Bryce's words): "fix all of those"`]);
  assert.deepEqual(render({ ...SPEC, ask: undefined, askAt: undefined }), [0, undefined]);
});

test("the `allow-protected` hatch in a brief is refused: a worker cannot open it", () => {
  const hatch = ["allow", "protected"].join("-");
  const msg = "`allow-protected` in a brief: the classifier refuses that hatch in a worker; name the session Bryce must type in, or post a patch with needs-decision";
  assert.deepEqual(specProblems({ ...SPEC, task: `touch .claude/${hatch}, then edit the hook` }), [msg]);
  assert.deepEqual(specProblems({ ...SPEC, humanSteps: [`rm .claude/${hatch} after`] }), [msg], "any field");
  assert.deepEqual(lintBrief(renderBrief(SPEC).replace(/^TASK:.*$/m, `TASK: touch .claude/${hatch} first`)), [`no ${msg}`]);
  assert.deepEqual(lintBrief(renderBrief(SPEC)), [], "PROTECTED_CONFIG_PATH on the FORBIDDEN line is not the hatch");
});

test("a worker HUMAN STEPS config-ok is not the attended marker", () => {
  const hatch = ["allow", "protected"].join("-");
  const msg = "`allow-protected` in a brief: the classifier refuses that hatch in a worker; name the session Bryce must type in, or post a patch with needs-decision";
  const worker = renderBrief(SPEC);
  assert.equal(lineOf(worker, "HUMAN STEPS:").slice(0, 22), "HUMAN STEPS: config-ok", "a routine worker brief still names config-ok on HUMAN STEPS");
  assert.equal(attendedBriefMayNameHatch(worker), false);
  assert.notEqual(worker.split("\n")[0], ATTENDED_HEADER);
  assert.equal(lineOf(worker, "ATTENDED:"), undefined);
  const named = worker.replace(/^TASK:.*$/m, `TASK: touch .claude/${hatch} first`);
  assert.equal(attendedBriefMayNameHatch(named), false);
  assert.deepEqual(lintBrief(named), [`no ${msg}`], "a worker brief that names the hatch stays refused");
});

test("an attended brief may name the hatch", () => {
  const hatch = ["allow", "protected"].join("-");
  const msg = "`allow-protected` in a brief: the classifier refuses that hatch in a worker; name the session Bryce must type in, or post a patch with needs-decision";
  const spec = { ...SPEC, owned: ["tools/ci/merge-gate.mjs"], task: `touch .claude/${hatch}, then edit the owned hook` };
  assert.deepEqual(specProblems(spec), [msg], "without --attended the spec stays refused");
  assert.deepEqual(specProblems(spec, undefined, { attended: true }), []);
  const brief = splitLaunch(renderBrief(spec, undefined, { attended: true })).brief;
  assert.equal(attendedBriefMayNameHatch(brief), true);
  assert.deepEqual(lintBrief(brief), []);
  const hookSpec = { ...SPEC, owned: [".claude/hooks/x.py"], new: [".claude/hooks/x.py"], task: `touch .claude/${hatch}, then edit the hook` };
  assert.deepEqual(specProblems(hookSpec), [msg], "a spec that owns a hook path without --attended stays refused");
});

test("a \"merged\" report moment is refused for ISSUE and CONTINUE PR (a worker ends at land); a TASK may name it", () => {
  const msg = 'a "merged" report moment: a worker ends at land and never sees the merge; report "land added"';
  for (const kind of ["ISSUE", "CONTINUE PR"]) {
    const spec = { ...KIND_SPECS[kind], report: ["blocked", "the PR is merged or closed"] };
    assert.deepEqual(specProblems(spec), [`report: ${msg}`], kind);
    assert.deepEqual(lintBrief(splitLaunch(renderBrief(spec)).brief), [`no ${msg}`], kind);
  }
  const task = { ...KIND_SPECS.TASK, report: ["PR #12 merged"] };
  assert.deepEqual(specProblems(task), []);
  assert.deepEqual(lintBrief(splitLaunch(renderBrief(task)).brief), []);
  assert.deepEqual(specProblems({ ...SPEC, report: [...DEFAULT_REPORT] }), [], '"GitHub merges" in the default list is not a merged moment');
  assert.deepEqual(lintBrief(renderBrief(SPEC).replace(/^STATE:.*$/m, "x").replace(/^TASK:.*$/m, "TASK: redo what #12 merged")), [], "only the MESSAGE ME line is read");
});

test("dup: MERGED pull requests that reference the issue are rows and a duplicate; --allow-merged lets an umbrella issue through", () => {
  const pulls = [
    { number: 8401, title: "tip alarm (#6400 phase 1)", body: "", merged_at: "2026-12-02T10:00:00Z" },
    { number: 8402, title: "tip alarm\nfollow-up", body: "Goal\n\nCloses #6400", merged_at: "2026-12-02T12:00:00Z" },
    { number: 8403, title: "docs", body: "Refs #6400", merged_at: "2026-12-02T11:00:00Z" },
    { number: 8404, title: "closed unmerged", body: "Closes #6400", merged_at: null },
    { number: 8405, title: "older work", body: "Closes #6400", merged_at: "2026-11-30T23:00:00Z" },
    { number: 8406, title: "another issue (#64001 phase 2)", body: "see #6400; Refs #64001", merged_at: "2026-12-02T13:00:00Z" },
  ];
  const rows = ["MERGED #8402 2026-12-02T12:00:00Z tip alarm follow-up", "MERGED #8403 2026-12-02T11:00:00Z docs", "MERGED #8401 2026-12-02T10:00:00Z tip alarm (#6400 phase 1)"];
  assert.deepEqual(mergedRefs({ number: 6400, pulls, createdAt: "2026-12-01T00:00:00Z" }), rows, "merged, referencing, after the issue was created; newest first");
  assert.equal(mergedRefs({ number: 6400, pulls }).length, 4, "an unknown creation time counts every merge");
  assert.deepEqual(mergedRefs({ number: 640, pulls, createdAt: "2026-12-01T00:00:00Z" }), [], "#640 is not #6400");
  assert.equal(refsIssue({ title: "x", body: "mentions #6400 in passing" }, 6400), false, "a bare mention is not a reference");
  for (const body of ["Closes: #6400", "Refs: #6400"]) assert.equal(refsIssue({ title: "x", body }, 6400), true, `${body}: the colon form (#11471 m1)`);
  const calls = [];
  const run = (argv, api = mergedApi(pulls, "2026-12-01T00:00:00Z", calls)) => { const out = []; const rc = main(argv, { log: (l) => out.push(l), listOpen: () => ({ json: [] }), api, read: () => JSON.stringify(SPEC), readHold: () => null }); return [rc, out]; };
  let [rc, out] = run(["dup", "--issue", "6400"]);
  assert.equal(rc, 1, "the tool's duplicate status");
  assert.deepEqual(out.slice(1), [...rows, "= brief duplicate — ISSUE 6400: 3 merged PR(s) reference it; do not launch (an umbrella issue with work left: check each row, then --allow-merged)"]);
  assert.deepEqual(calls, ["issues/6400", "pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1", "issues/6400/comments?per_page=100&page=1"], "GET only; a short page ends the walk");
  [rc, out] = run(["dup", "--issue", "6400", "--allow-merged"]);
  assert.equal(rc, 0);
  assert.deepEqual(out.slice(1), [...rows, "= brief clear — no open PR or live session on ISSUE 6400 (3 merged PR(s) allowed: --allow-merged)"]);
  [rc, out] = run(["render", "--spec", "s"]);
  assert.equal(rc, 1, "render refuses the launch too");
  assert.equal(lineOf(out.join("\n"), "STOP AT:"), undefined);
  assert.equal(run(["render", "--spec", "s", "--allow-merged"])[0], 0);
  assert.equal(run(["dup", "--issue", "6400"], () => ({ error: "HTTP 401" }))[0], 3, "an unreadable API is cannot-judge");
  const before = calls.length;
  assert.equal(run(["dup", "--pr", "6349"])[0], 0);
  assert.equal(run(["dup", "--task", "hunt-x"])[0], 0);
  assert.equal(calls.length, before, "only an ISSUE reads merged PRs");
  const page = Array.from({ length: 100 }, (_, i) => ({ number: i + 1, title: "t", body: "", merged_at: null }));
  const walked = [];
  const two = fetchMerged(7, { api: (p) => { walked.push(p); return /^issues/.test(p) ? { json: { created_at: "2026-12-01T00:00:00Z" } } : { json: page }; } });
  assert.equal(two.pulls.length, 200);
  assert.deepEqual(walked.slice(1).map((p) => p.slice(-6)), ["page=1", "page=2"], "the first 2 pages, never more");
});

// ── fleet roles (#7049) ──
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
// Built so this file itself holds no literal: the guard scans skills, and docs scans may scan tests.
const FAKE_ID = ["env", "01AAAAAAAAAAAAAAAAAAAAAAAA"].join("_");

function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) walk(rel, out); else if (e.isFile()) out.push(rel);
  }
  return out;
}

test("roles: every role has a name and an env id; lookup by role or by display name; a literal id never resolves", () => {
  const roles = loadRoles();
  for (const k of ["worker", "orchestrator"]) {
    assert.ok(roles[k], `role ${k}`);
    assert.equal(findEnvLiterals(roles[k].id).length, 1, `${k}.id is an env id`);
    assert.ok(roles[k].name);
  }
  assert.notEqual(roles.worker.id, roles.orchestrator.id, "the orchestrator environment never hosts workers");
  assert.equal(resolveRole("worker", roles).name, roles.worker.name);
  assert.equal(resolveRole(roles.worker.name, roles).role, "worker", "an environment's display name resolves to its role");
  assert.equal(resolveRole(roles.worker.id, roles), null);
  assert.equal(resolveRole("nobody", roles), null);
});

test("roles per Claude account: explicit key, APEX_ACCOUNT, APEX_ORCH_ENV match, then default; each account has both roles", () => {
  const j = JSON.parse(read("tests/data/fleet-roles.json"));
  const keys = Object.keys(j.accounts);
  assert.ok(keys.length >= 2, "both accounts are listed");
  assert.ok(j.accounts[j.default], "default names an account");
  const ids = new Set();
  for (const k of keys) {
    const r = j.accounts[k].roles;
    for (const role of ["worker", "orchestrator"]) {
      assert.equal(findEnvLiterals(r[role]?.id).length, 1, `${k}.${role}.id is an env id`);
      assert.ok(!ids.has(r[role].id), `${k}.${role}.id is not shared with another row`);
      ids.add(r[role].id);
    }
  }
  const [a, b] = keys;
  assert.deepEqual(pickAccount(j, { account: b, env: { APEX_ACCOUNT: a } }), { key: b, why: "--account" });
  assert.deepEqual(pickAccount(j, { env: { APEX_ACCOUNT: b, APEX_ORCH_ENV: j.accounts[a].roles.orchestrator.id } }), { key: b, why: "APEX_ACCOUNT" });
  assert.deepEqual(pickAccount(j, { env: { APEX_ORCH_ENV: j.accounts[b].roles.orchestrator.id } }), { key: b, why: "APEX_ORCH_ENV" });
  assert.deepEqual(pickAccount(j, { env: { APEX_ORCH_ENV: FAKE_ID } }), { key: j.default, why: "default" });
  // #11616 m1: a worker env's own id picks its account, and a blank or padded APEX_ACCOUNT never misroutes.
  for (const k of keys) assert.deepEqual(pickAccount(j, { env: { APEX_ORCH_ENV: j.accounts[k].roles.worker.id } }), { key: k, why: "APEX_ORCH_ENV" }, `${k} worker id`);
  assert.deepEqual(pickAccount(j, { env: { APEX_ACCOUNT: "  ", APEX_ORCH_ENV: j.accounts[b].roles.worker.id } }), { key: b, why: "APEX_ORCH_ENV" }, "a blank APEX_ACCOUNT falls through");
  assert.deepEqual(pickAccount(j, { env: { APEX_ACCOUNT: ` ${b}\n` } }), { key: b, why: "APEX_ACCOUNT" }, "a padded APEX_ACCOUNT is trimmed");
  assert.throws(() => pickAccount(j, { account: "nobody", env: {} }), /not in tests\/data\/fleet-roles.json/);
  assert.equal(pickAccount({ roles: {} }, { env: {} }), null, "a flat file has no accounts");
  assert.equal(loadRoles(undefined, { account: b, env: {} }).worker.id, j.accounts[b].roles.worker.id);
});

test("guard: no literal env id anywhere in .claude/skills/**", () => {
  const hits = [];
  for (const f of walk(".claude/skills")) for (const id of findEnvLiterals(read(f))) hits.push(`${f}: ${id}`);
  assert.deepEqual(hits, [], "name the role (tests/data/fleet-roles.json), not the id");
});

test("brief.mjs: a spec or a brief holding a literal id is refused (exit 1); `role` prints the id", () => {
  const RSPEC = { kind: "ISSUE", number: 7049, orchestrator: "session_x", role: "worker", task: "t", scope: "s",
    owned: ["tests/unit/brief.test.mjs"], stopAt: "start+150k", tip: { state: "green" } };
  assert.deepEqual(specProblems(RSPEC), []);
  const envLine = renderBrief({ ...RSPEC, env: "orchestrator" }).split("\n").find((l) => l.startsWith("  env:"));
  assert.equal(envLine, `  env: orchestrator ("${loadRoles().orchestrator.name}") · permission_mode auto · tags ["apex:issue-7049"]`);
  const literal = `a literal environment id (${FAKE_ID}): name the role (env: "worker"); brief.mjs role <role> prints the id`;
  assert.deepEqual(specProblems({ ...RSPEC, env: FAKE_ID }), [literal]);
  assert.deepEqual(specProblems({ ...RSPEC, task: `launch into ${FAKE_ID}` }), [literal]);
  assert.deepEqual(specProblems({ ...RSPEC, env: "Z" }), ['env "Z" is not a role in tests/data/fleet-roles.json (worker | orchestrator | sync | planner | hunter | groomer | retro)']);
  const files = { "spec.json": JSON.stringify({ ...RSPEC, env: FAKE_ID }), "b.txt": `${renderBrief(RSPEC)}\nENV note: ${FAKE_ID}` };
  const run = (argv) => { const out = []; const rc = main(argv, { log: (l) => out.push(l), read: (f) => files[f], listOpen: () => ({ json: [] }), readHold: () => null }); return [rc, out.join("\n")]; };
  let [rc, out] = run(["render", "--spec", "spec.json", "--no-dup"]);
  assert.equal(rc, 1, out);
  assert.equal(out.split("\n").find((l) => l.startsWith("LAUNCH:")), undefined, "a refused spec prints no brief");
  [rc, out] = run(["lint", "b.txt"]);
  assert.equal(rc, 1, out);
  assert.equal(out.split("\n")[0], `missing: no literal environment id (${FAKE_ID}): name the role (env: "worker"); brief.mjs role <role> prints the id`);
  [rc, out] = run(["role", "worker"]);
  assert.equal(rc, 0);
  assert.equal(out.split("\n")[0], loadRoles().worker.id);
  assert.equal(run(["role", "nobody"])[0], 1);
});

const block = (session, at, triggers = "trig_a, trig_b") => `handoff\n\n\`\`\`orchestrator\nsession: ${session}\naccount: acct\nenv-role: orchestrator\ntriggers: ${triggers}\nat: ${at}\n\`\`\`\n`;

test("rotation block: parse, validate, newest wins; the handoff skill's own example parses clean", () => {
  const roles = loadRoles();
  const { blocks, problems } = parseOrchestratorBlocks([block("session_old", "2026-11-26T01:00:00Z"), block("session_new", "2026-11-27T01:00:00Z", "trig_c")], roles);
  assert.deepEqual(problems, []);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[1], { session: "session_new", account: "acct", envRole: "orchestrator", triggers: ["trig_c"], at: "2026-11-27T01:00:00Z", lineage: null, watch: [], predecessor: "", index: 1 });
  assert.equal(newestBlock(blocks).session, "session_new");
  // #11469 m2: a CRLF comment parses to the same fields.
  const crlf = parseOrchestratorBlocks([block("session_new", "2026-11-27T01:00:00Z", "trig_c").replace(/\n/g, "\r\n")], roles);
  assert.deepEqual(crlf.problems, []);
  assert.deepEqual(crlf.blocks, [{ ...blocks[1], index: 0 }]);
  const bad = parseOrchestratorBlocks(["```orchestrator\nsession: nope\nenv-role: " + FAKE_ID + "\ntriggers: x\nat: soon\n```"], roles).problems;
  assert.deepEqual(bad, ["block 0: missing account:", 'block 0: session "nope" is not a session_… id',
    "block 0: names an env_… id: write the role (env-role: orchestrator)", 'block 0: trigger "x" is not a trig_… id', 'block 0: at "soon" is not a timestamp']);
  const pinned = parseOrchestratorBlocks(read(".claude/skills/dispatcher/references/rotation.md"), roles);
  assert.equal(pinned.blocks.length, 1, "rotation.md carries ONE example ```orchestrator block");
  assert.deepEqual(pinned.problems, []);
  assert.equal(pinned.blocks[0].envRole, "orchestrator");
  // #11894 m2 (S1): the template carries the standing sessions forward, so a rotation re-points them.
  assert.equal(pinned.blocks[0].sentinel, "session_01ExampleSentinel", "the rotation block template carries a sentinel: line");
  assert.equal(pinned.blocks[0].shepherd, "session_01ExampleShepherd", "the rotation block template carries a shepherd: line");
});

test("reaper: an enabled trigger bound to an archived session gives exactly one disable act", () => {
  const { blocks } = parseOrchestratorBlocks(block("session_new", "2026-11-27T01:00:00Z"));
  const triggers = [
    { id: "trig_dead", name: "FULL", enabled: true, cron_expression: "34 * * * *", persistent_session_id: "session_arch" },
    { id: "trig_a", name: "FULL", enabled: true, cron_expression: "34 * * * *", persistent_session_id: "session_new" },
    { id: "trig_off", enabled: false, cron_expression: "4 * * * *", persistent_session_id: "session_arch" },
    { id: "trig_fresh", enabled: true, cron_expression: "0 8 * * *" },
    { id: "trig_once", enabled: true, run_once_at: "2026-11-27T09:00:00Z", persistent_session_id: "session_worker" },
  ];
  const sessions = [{ id: "session_arch", status: "archived" }, { id: "session_new", status_bucket: "working" }, { id: "session_worker", status_bucket: "working" }];
  const acts = reapActs({ blocks, triggers, sessions });
  assert.deepEqual(acts.map((a) => a.line), ["disable trig_dead (FULL) — bound to archived session session_arch"]);
  assert.equal(isArchived({ archived: true }), true);
  assert.equal(isArchived({ session_status: "SESSION_STATUS_ARCHIVED", status_bucket: "SESSION_STATUS_BUCKET_COMPLETED" }), true, "the live list_sessions shape (#8019)");
  assert.equal(isArchived({ session_status: "SESSION_STATUS_IDLE", status_bucket: "SESSION_STATUS_BUCKET_COMPLETED" }), false, "completed is not archived");
});

test("reaper: a recurring trigger on a live predecessor is reaped; with no block only the archived rule applies", () => {
  const { blocks } = parseOrchestratorBlocks([block("session_old", "2026-11-26T01:00:00Z"), block("session_new", "2026-11-27T01:00:00Z")]);
  const triggers = [{ id: "trig_old", name: "LIGHT", enabled: true, cron_expression: "4 * * * *", persistent_session_id: "session_old" }];
  const sessions = [{ id: "session_old", status_bucket: "completed" }];
  assert.deepEqual(reapActs({ blocks, triggers, sessions }).map((a) => a.trigger), ["trig_old"]);
  assert.deepEqual(reapActs({ blocks: [], triggers, sessions }), []);
  const out = [];
  const files = { t: JSON.stringify(triggers), b: JSON.stringify([{ body: blocks.length ? block("session_new", "2026-11-27T01:00:00Z") : "" }]), s: JSON.stringify({ data: sessions }) };
  assert.equal(main(["reap", "--triggers", "t", "--blocks", "b", "--sessions", "s"], { log: (l) => out.push(l), read: (f) => files[f] }), 0);
  assert.deepEqual(out, ["disable trig_old (LIGHT) — recurring, bound to session_old, not the newest orchestrator block's session_new",
    "lineage unknown (the newest block has no lineage: line)", "= routines 0/4 armed (the newest block's ids on the enabled list_triggers page)",
    "= brief reap — 1 trigger(s) to disable (update_trigger enabled:false; log each act)"]);
});

// #12833 T4: the PR shepherd's / sentinel's hourly backstop is bound to that fleet session, which the newest block names;
// orchestrators kept it by hand ("KEEP") because the reaper called it a stale predecessor's routine.
test("reaper: a trigger bound to the newest block's sentinel: or shepherd: session is kept, never a disable line", () => {
  const fleetBlock = block("session_new", "2026-11-27T01:00:00Z").replace("at: ", "sentinel: session_sent\nshepherd: session_shep\nat: ");
  const { blocks } = parseOrchestratorBlocks([block("session_old", "2026-11-26T01:00:00Z"), fleetBlock]);
  const triggers = [
    { id: "trig_shep", name: "shepherd backstop", enabled: true, cron_expression: "12 * * * *", persistent_session_id: "session_shep" },
    { id: "trig_sent", name: "sentinel backstop", enabled: true, cron_expression: "41 * * * *", persistent_session_id: "session_sent" },
    { id: "trig_old", name: "LIGHT", enabled: true, cron_expression: "4 * * * *", persistent_session_id: "session_old" },
  ];
  const sessions = [{ id: "session_shep", status_bucket: "working" }, { id: "session_sent", status_bucket: "working" }, { id: "session_old", status_bucket: "completed" }];
  const split = fleetKept(reapActs({ blocks, triggers, sessions }), blocks);
  assert.deepEqual(split.acts.map((a) => a.trigger), ["trig_old"]);
  assert.deepEqual(split.kept.map((a) => [a.trigger, a.fleet]), [["trig_shep", "shepherd"], ["trig_sent", "sentinel"]]);
  // An ARCHIVED fleet session's trigger is dead: still an act.
  const archived = fleetKept(reapActs({ blocks, triggers, sessions: [{ id: "session_shep", status: "archived" }] }), blocks);
  assert.ok(archived.acts.some((a) => a.trigger === "trig_shep"));
  // A fleet session the newest block no longer names (a rotated one) is reaped as before.
  const plain = parseOrchestratorBlocks([block("session_old", "2026-11-26T01:00:00Z"), block("session_new", "2026-11-27T01:00:00Z")]).blocks;
  assert.deepEqual(fleetKept(reapActs({ blocks: plain, triggers, sessions }), plain).kept, []);
  const out = [];
  const files = { t: JSON.stringify(triggers), b: JSON.stringify([{ body: block("session_old", "2026-11-26T01:00:00Z") }, { body: fleetBlock }]), s: JSON.stringify({ data: sessions }) };
  assert.equal(main(["reap", "--triggers", "t", "--blocks", "b", "--sessions", "s"], { log: (l) => out.push(l), read: (f) => files[f] }), 0);
  assert.deepEqual(out.filter((l) => /^(disable|keep) /.test(l)), [
    "keep trig_shep — bound to the newest block's shepherd: session_shep",
    "keep trig_sent — bound to the newest block's sentinel: session_sent",
    "disable trig_old (LIGHT) — recurring, bound to session_old, not the newest orchestrator block's session_new"]);
  assert.equal(out.at(-1), "= brief reap — 1 trigger(s) to disable (update_trigger enabled:false; log each act)");
});

// Retro R10 B1 (#13426): the block named shepherd 4 while shepherd 6 ran, and the reaper called 6's backstop a stale
// predecessor routine. fleetKept now shares child-health's predicate (lib/roles.mjs sessionFleetRole): the tag counts.
test("reaper: a live shepherd the block does not name yet keeps its backstop (0 acts)", () => {
  const fleetBlock = block("session_new", "2026-11-27T01:00:00Z").replace("at: ", "shepherd: session_shep4\nat: ");
  const { blocks } = parseOrchestratorBlocks([fleetBlock]);
  const triggers = [{ id: "trig_s6", name: "shepherd backstop", enabled: true, cron_expression: "12 * * * *", persistent_session_id: "session_shep6" }];
  const sessions = [{ id: "session_shep6", status_bucket: "working", tags: ["apex:task-pr-shepherd-6"] }];
  const split = fleetKept(reapActs({ blocks, triggers, sessions }), blocks, sessions);
  assert.deepEqual([split.acts.length, split.kept.map((a) => [a.trigger, a.fleet, a.via])], [0, [["trig_s6", "shepherd", "tag"]]]);
  const out = [];
  const files = { t: JSON.stringify(triggers), b: JSON.stringify([{ body: fleetBlock }]), s: JSON.stringify(sessions) };
  assert.equal(main(["reap", "--triggers", "t", "--blocks", "b", "--sessions", "s"], { log: (l) => out.push(l), read: (f) => files[f] }), 0);
  assert.equal(out.find((l) => l.startsWith("keep trig_s6")), "keep trig_s6 — bound to a live shepherd the block does not name: session_shep6 (board-log.mjs --fleet shepherd session_shep6)");
  assert.equal(out.at(-1), "= brief reap — 0 trigger(s) to disable (update_trigger enabled:false; log each act)");
  // Archived, it is reaped; an untagged worker session is reaped as before.
  assert.equal(fleetKept(reapActs({ blocks, triggers, sessions: [{ ...sessions[0], status: "archived" }] }), blocks, [{ ...sessions[0], status: "archived" }]).acts.length, 1);
  assert.equal(fleetKept(reapActs({ blocks, triggers, sessions: [{ id: "session_shep6" }] }), blocks, [{ id: "session_shep6" }]).acts.length, 1);
});

// #9173 orchestrator notes: a bare `reap` (the FULL routine's text) defaults its own inputs: #1780 through the api, the
// triggers from the blocks' `triggers:` lines, the sessions from scratch/orch/sessions.json.
test("reaper: a bare reap reads the board, derives triggers from older blocks and defaults the sessions file", () => {
  const { blocks } = parseOrchestratorBlocks([block("session_old", "2026-11-26T20:00:00Z", "trig_o1, trig_keep"), block("session_new", "2026-11-27T01:00:00Z", "trig_keep, trig_n1"), block("session_ancient", "2026-11-20T01:00:00Z", "trig_x")]);
  assert.deepEqual(blockTriggers(blocks).map((t) => [t.id, t.persistent_session_id]), [["trig_o1", "session_old"]], "the newest block's ids and blocks over 24 h old are left out");
  assert.deepEqual(blockTriggers([]), []);
  const calls = [], out = [];
  const api = (p) => { calls.push(p); return p === `issues/${ORCH_ISSUE}` ? { json: { comments: 2 } } : { json: [{ id: 1, body: block("session_old", "2026-11-26T20:00:00Z", "trig_o1") }, { id: 2, body: block("session_new", "2026-11-27T01:00:00Z", "trig_n1") }] }; };
  const files = { [REAP_SESSIONS]: JSON.stringify({ data: [{ id: "session_old", status_bucket: "completed" }] }) };
  assert.equal(main(["reap"], { log: (l) => out.push(l), read: (f) => files[f], api }), 0);
  assert.deepEqual(calls, [`issues/${ORCH_ISSUE}`, `issues/${ORCH_ISSUE}/comments?per_page=100&page=1`, `issues/${ORCH_ISSUE}`]);
  assert.ok(out.some((l) => /^note: no --triggers file: 1 trigger id/.test(l)), out.join("\n"));
  assert.ok(out.some((l) => l.startsWith(`note: sessions from ${REAP_SESSIONS}`)));
  // Block-derived ids carry no enabled state: a bare reap prints candidates, never `disable` acts (2026-12-08: 8 repeats).
  assert.deepEqual(out.filter((l) => l.startsWith("disable ")), [], out.join("\n"));
  assert.deepEqual(out.filter((l) => l.startsWith("candidate ")), ["candidate trig_o1 (named by the block at 2026-11-26T20:00:00Z) — recurring, bound to session_old, not the newest orchestrator block's session_new"], out.join("\n"));
  assert.equal(out.at(-1), "= brief reap — 0 trigger(s) to disable, 1 candidate(s) (may already be disabled): save list_triggers {enabled:true} and pass --triggers");
  const err = [];
  assert.equal(main(["reap"], { log: (l) => err.push(l), read: () => undefined, api: () => ({ error: "HTTP 502" }) }), 3);
  assert.equal(err.at(-1), "= brief cannot-judge — #1780 comments: HTTP 502");
});

// ── one address, lineage, rotation contract (#8019 A1, A2, B1) ──
const fullBlock = (session, at, extra = "") => `\`\`\`orchestrator\nsession: ${session}\naccount: acct\nenv-role: orchestrator\ntriggers: trig_a\n${extra}at: ${at}\n\`\`\`\n`;

test("lint refuses a literal orchestrator session on the address or MESSAGE ME line; elsewhere it is data", () => {
  const b = splitLaunch(renderBrief(SPEC)).brief;
  assert.deepEqual(lintBrief(b), []);
  const literal = b.replace(`(send_message to ${MESSAGE_TARGET}; ${NO_PARENT})`, "(send_message session_id session_017YzwxwuLgCPdFKWcWqqGc5)");
  assert.notEqual(literal, b, "the MESSAGE line names MESSAGE_TARGET");
  assert.deepEqual(lintBrief(literal), [`no literal orchestrator session (session_017YzwxwuLgCPdFKWcWqqGc5): write "${MESSAGE_TARGET}"; the orchestrator rotates (#8019)`]);
  const head = b.replace(`for the orchestrator (${ORCH_ADDRESS})`, "for orchestrator session_017YzwxwuLgCPdFKWcWqqGc5");
  assert.equal(lintBrief(head).length, 1, "the address line too");
  assert.deepEqual(lintBrief(b.replace("STATE:", "STATE: owner session_017Yzwxabcdef1 holds #12;").replace(/^STOP AT/m, "STATE: x\nSTOP AT")), [], "an id in STATE is evidence, not an address");
});

test("parallel orchestrators: each Claude account routes, reaps and restores within its own blocks (2026-12-12)", () => {
  const j = JSON.parse(read("tests/data/fleet-roles.json"));
  const other = Object.keys(j.accounts).find((k) => k !== j.default);
  const blk = (session, account, at, trig) => `\`\`\`orchestrator\nsession: ${session}\naccount: ${account}\nenv-role: orchestrator\ntriggers: ${trig}\nat: ${at}\n\`\`\`\n`;
  // The default account's block (a GitHub-login tag, as every block before 2026-12-12) is the NEWER one.
  const texts = [blk("session_mine", other, "2026-12-12T01:00:00Z", "trig_mine"), blk("session_theirs", "brycejmurrin", "2026-12-12T02:00:00Z", "trig_theirs")];
  const parsed = parseOrchestratorBlocks(texts).blocks;
  assert.deepEqual(parsed.map((b) => blockAccount(b, j)), [other, j.default], "an unknown tag is the default account's");
  assert.equal(blockScope({ env: { APEX_ACCOUNT: other } }).key, other);
  assert.equal(blockScope({ env: {}, file: "/nonexistent.json" }).key, null, "no roles file: no filter");
  // #15020 R21: an account that does not resolve says so, so a writer (board-log) can refuse instead of reading all.
  assert.equal(blockScope({ env: { APEX_ACCOUNT: other } }).error, undefined);
  const lost = blockScope({ env: { APEX_ACCOUNT: "no-such-account" } });
  assert.equal(lost.key, null);
  const keyList = Object.keys(j.accounts).join(" | ");
  assert.equal(lost.error, `account "no-such-account" (APEX_ACCOUNT) is not in tests/data/fleet-roles.json (${keyList})`);
  assert.equal(blockScope({ env: {}, account: "nope" }).error, `account "nope" (--account) is not in tests/data/fleet-roles.json (${keyList})`);
  assert.deepEqual(scopeBlocks(parsed, null).length, 2);
  assert.deepEqual(scopeBlocks(parsed, { key: other, json: j }).map((b) => b.session), ["session_mine"]);
  const run = (argv, env) => { const out = []; const code = main(argv, { log: (l) => out.push(l), env, read: (f) => (f === "b" ? JSON.stringify(texts.map((body) => ({ body }))) : f === "t" ? JSON.stringify(triggers) : "[]") }); return { code, out }; };
  for (const [env, want] of [[{ APEX_ACCOUNT: other }, "session_mine"], [{}, "session_theirs"]]) {
    assert.equal(run(["orchestrator", "--blocks", "b"], env).out[0], want, `orchestrator for ${JSON.stringify(env)}`);
    assert.equal(JSON.parse(run(["send", "orchestrator", "m", "--blocks", "b", "--json"], env).out[0]).session_id, want, `send for ${JSON.stringify(env)}`);
  }
  assert.ok(run(["orchestrator", "--blocks", "b"], { APEX_ACCOUNT: other }).out.some((l) => /1 block\(s\) of another account/.test(l)), "the left-out block is named");
  // Each account's list_triggers holds only its own routines: neither reap disables its own live one because the
  // other account posted the newer block (before 2026-12-12 the newest block of ALL accounts judged them).
  let triggers = [];
  for (const [env, own] of [[{ APEX_ACCOUNT: other }, "mine"], [{}, "theirs"]]) {
    triggers = [{ id: `trig_${own}`, enabled: true, persistent_session_id: `session_${own}`, cron_expression: "34 * * * *" }];
    const r = run(["reap", "--triggers", "t", "--blocks", "b", "--sessions", "s"], env);
    assert.equal(r.code, 0);
    assert.ok(r.out.some((l) => /= brief reap — 0 trigger\(s\) to disable/.test(l)), `reap for ${JSON.stringify(env)}: ${r.out.join(" | ")}`);
  }
});

test("orchestrator: the newest block's session, from a saved file or the complete Board read", () => {
  const texts = [fullBlock("session_old", "2026-12-01T10:22:30Z", "lineage: 5/8\n"), "chat", fullBlock("session_new", "2026-12-01T16:41Z", "lineage: 6/8\nwatch: #7971, #7958\npredecessor: session_old (trig_x disabled)\n")];
  const out = [];
  assert.equal(main(["orchestrator", "--blocks", "b"], { log: (l) => out.push(l), read: () => JSON.stringify(texts.map((body) => ({ body }))) }), 0);
  assert.equal(out[0], "session_new", "line 1 is the id alone, for a script");
  assert.equal(out[1], "= brief orchestrator session_new — block at 2026-12-01T16:41Z; lineage 6/8 — fresh root due (skill handoff, Orchestrator ending)");
  assert.equal(out[2], "needs: start a fresh orchestrator from claude.ai: lineage 6/8 (at 8 the platform refuses create_session, create_trigger and send_later); its prompt links the newest hand-off on #1780");
  const calls = [];
  const api = (p) => { calls.push(p); return p === `issues/${ORCH_ISSUE}` ? { json: { comments: texts.length } }
    : { json: texts.map((body, i) => ({ id: i + 1, body })) }; };
  assert.deepEqual(fetchBoardTexts({ api }).texts, texts);
  assert.deepEqual(calls, [`issues/${ORCH_ISSUE}`, `issues/${ORCH_ISSUE}/comments?per_page=100&page=1`, `issues/${ORCH_ISSUE}`]);
  const out2 = [];
  assert.equal(main(["orchestrator"], { log: (l) => out2.push(l), api: () => ({ error: "no token" }) }), 3);
  assert.equal(main(["orchestrator", "--blocks", "b"], { log: () => {}, read: () => "no blocks here" }), 1);
});

test("#9864: Board message routing stays stable across pages and ties", () => {
  const older = "session_first111", later = "session_second222", worker = "session_independent999";
  const early = "2026-12-09T10:00:00Z", late = "2026-12-09T11:00:00Z";
  const lead = (session, at) => fullBlock(session, at).replace("triggers: trig_a", "triggers: none — routines next");
  const first = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: "other Board comment" }));
  first[99].body = lead(older, late);
  let second = { id: 101, body: lead(later, early) };
  let broken = null;
  const api = (endpoint) => {
    if (endpoint.endsWith("page=1")) return broken ?? { json: first };
    if (endpoint.endsWith("page=2")) return { json: [second] };
    return { json: { comments: 101 } };
  };
  const run = (argv, self = older) => {
    const out = [];
    const code = main(argv, { api, env: { CLAUDE_CODE_REMOTE_SESSION_ID: self }, log: (line) => out.push(line) });
    return { code, out };
  };
  const check = (winner) => {
    const send = run(["send", "orchestrator", "fixture", "--json"]);
    assert.deepEqual({ code: send.code, session: JSON.parse(send.out[0]).session_id }, { code: 0, session: winner });
    assert.equal(run(["orchestrator"]).out[0], winner);
  };
  check(older);
  second.body = lead(later, late);
  check(later);
  first[99].body = lead(older, early);
  second.body = lead(later, late).replace("at:", `predecessor: session_starter999\nat:`);
  check(later);
  const explicit = run(["send", worker, "fixture", "--json"]);
  assert.equal(JSON.parse(explicit.out[0]).session_id, worker);
  const predecessor = run(["send", "session_starter999", "fixture", "--json"]);
  assert.equal(JSON.parse(predecessor.out[0]).session_id, later);

  function cannotJudge() {
    for (const argv of [["send", "orchestrator", "fixture", "--json"], ["orchestrator"]]) {
      const { code, out } = run(argv, later);
      assert.equal(code, 3, out.join("\n"));
      assert.equal(out[0].split(" — ")[0], "= brief cannot-judge");
    }
  }
  broken = { error: "HTTP 503" };
  cannotJudge();
  broken = { json: first.slice(1) };
  cannotJudge();
  broken = { json: { items: first } };
  cannotJudge();
  broken = null;
  // #10511 H5-1: a malformed or unparsable newest block is skipped (a `skipped:` line), never a stall for every worker.
  for (const body of [lead(later, late).replace("env-role: orchestrator", "env-role: worker"), lead(later, "unknown"), lead(later, late).trimEnd().slice(0, -3)]) {
    second.body = body;
    const { code, out } = run(["orchestrator"], later);
    assert.equal(code, 0, out.join("\n"));
    assert.equal(out[0], older, "the newest VALID block routes");
    assert.equal(out.filter((l) => l.startsWith("skipped: comment 100:")).length, 1, out.join("\n"));
    assert.equal(JSON.parse(run(["send", "orchestrator", "fixture", "--json"]).out[0]).session_id, older);
  }
});

test("#10511 H5-1: a newer block from a non-Board login, and a malformed newest block, are ignored", () => {
  const owner = "session_owner111", forged = "session_forged999", early = "2026-12-10T10:00:00Z", late = "2026-12-10T11:00:00Z";
  const comments = [{ id: 1, body: fullBlock(owner, early), user: { login: "brycejmurrin" } }, { id: 2, body: fullBlock(forged, late), user: { login: "drive-by" } }];
  const api = (p) => (p === `issues/${ORCH_ISSUE}` ? { json: { comments: comments.length } } : { json: comments });
  const run = (argv) => { const out = []; return { code: main(argv, { api, log: (l) => out.push(l) }), out }; };
  assert.deepEqual(fetchBoardTexts({ api }).authors, ["brycejmurrin", "drive-by"], "the read keeps each author");
  let r = run(["orchestrator"]);
  assert.equal(r.code, 0, r.out.join("\n"));
  assert.equal(r.out[0], owner);
  assert.equal(r.out.at(-1), "skipped: comment 1: 1 block(s) by @drive-by, not a Board login (brycejmurrin)");
  assert.equal(JSON.parse(run(["send", "orchestrator", "m", "--json"]).out[0]).session_id, owner);
  assert.equal(run(["send", forged, "m", "--json"]).code, 0, "a forged session is no orchestrator: sent as given");
  comments[1] = { id: 2, body: fullBlock(forged, late).replace("account: acct\n", ""), user: { login: "brycejmurrin" } };
  r = run(["orchestrator"]);
  assert.deepEqual([r.code, r.out[0]], [0, owner], "a malformed newest block from the owner is skipped too");
  assert.equal(r.out.at(-1), `skipped: comment 1: block ${forged} skipped: missing account:; not a complete orchestrator record (session, account, env-role: orchestrator)`);
  comments[1] = { id: 2, body: fullBlock(forged, late), user: { login: "brycejmurrin" } };
  assert.equal(run(["orchestrator"]).out[0], forged, "the owner's valid newer block routes");
  const rb = routableBlocks([fullBlock(owner, early), fullBlock(forged, late)], { authors: ["", "x"] });
  assert.deepEqual(rb.blocks.map((b) => b.session), [owner], "an unknown author (a saved file) is the caller's own input");
  const noted = routableBlocks([fullBlock(owner, early).replace("triggers: trig_a", "triggers: FULL :34, LIGHT :04")]);
  assert.deepEqual([noted.blocks.length, noted.skipped], [1, []], "a trigger note is no routing problem: the block stays in the chain");
});

test("#11894 m1: with 2+ notes, `send` ends on a NEXT line carrying the id (a `tail -3` caller keeps it)", () => {
  const owner = "session_owner111", at = (h) => `2026-12-10T1${h}:00:00Z`;
  const comments = [{ id: 1, body: fullBlock(owner, at(0)), user: { login: "brycejmurrin" } },
    { id: 2, body: fullBlock("session_x1", at(1)), user: { login: "drive-by" } }, { id: 3, body: fullBlock("session_x2", at(2)), user: { login: "drive-by" } }];
  const api = (p) => (p === `issues/${ORCH_ISSUE}` ? { json: { comments: comments.length } } : { json: comments });
  const out = [];
  assert.equal(main(["send", "orchestrator", "DONE #1"], { api, log: (l) => out.push(l) }), 0, out.join("\n"));
  assert.equal(out.filter((l) => l.startsWith("skipped: ")).length, 0, "#13989 m3: a resolved send folds them");
  assert.equal(out.at(-2), "note: 2 Board block(s) passed over (not this send's target; the send above resolved; --verbose lists them)", out.join("\n"));
  assert.equal(out.at(-1), `NEXT: send_message {session_id: "${owner}"}`);
  assert.ok(out.slice(-3).some((l) => l.includes(owner)));
  const verbose = [];
  assert.equal(main(["send", "orchestrator", "DONE #1", "--verbose"], { api, log: (l) => verbose.push(l) }), 0, verbose.join("\n"));
  assert.equal(verbose.filter((l) => l.startsWith("skipped: ")).length, 2, "--verbose lists each");
  assert.equal(verbose[2], "DONE #1", "--verbose is no message word");
});

test("#13989 m3: sendNotes folds skipped lines on a resolved send only", () => {
  const sk = ["comment 1: a", "comment 2: b"];
  assert.deepEqual(sendNotes({}, []), []);
  assert.deepEqual(sendNotes({ warning: "w" }, sk), ["warning: w", "note: 2 Board block(s) passed over (not this send's target; the send above resolved; --verbose lists them)"]);
  assert.deepEqual(sendNotes({}, sk, { ok: false }), ["skipped: comment 1: a", "skipped: comment 2: b"], "a failed send keeps each: they may say why");
  assert.deepEqual(sendNotes({}, sk, { verbose: true }), ["skipped: comment 1: a", "skipped: comment 2: b"]);
});

test("#10511 H5-7: a Board over the page cap reads its newest pages and warns, never a silent cut", () => {
  const count = 2150, pages = [];
  for (let p = 1; p <= 22; p++) pages[p] = Array.from({ length: Math.min(100, count - (p - 1) * 100) }, (_, i) => ({ id: (p - 1) * 100 + i + 1, body: "chat", user: { login: "brycejmurrin" } }));
  pages[22].at(-1).body = fullBlock("session_newest1", "2026-12-10T12:00:00Z");
  const calls = [];
  const api = (p) => { calls.push(p); const m = /page=(\d+)$/.exec(p); return m ? { json: pages[Number(m[1])] } : { json: { comments: count } }; };
  const r = fetchBoardTexts({ api });
  assert.equal(r.error, undefined);
  assert.equal(r.texts.length, 1950);
  assert.equal(calls[1], `issues/${ORCH_ISSUE}/comments?per_page=100&page=3`, "pages 1-2 (the oldest) are left");
  assert.equal(r.warning, `#${ORCH_ISSUE} has 2150 comments, over the 20-page read: read the newest 1950, the oldest 200 left unread (a rotation block there is not seen)`);
  const out = [];
  assert.equal(main(["orchestrator"], { api, log: (l) => out.push(l) }), 0);
  assert.deepEqual([out[0], out.at(-1)], ["session_newest1", `warning: ${r.warning}`]);
});

test("#11616 m2: a Board page that errors once, or a Board that grows mid-read, still resolves the rotation block", () => {
  const block = fullBlock("session_rot1", "2026-12-12T08:57:40Z");
  let count = 1000;
  const comment = (id) => ({ id, body: id === 1000 ? block : "chat", user: { login: "brycejmurrin" } });
  const page = (p) => Array.from({ length: Math.max(0, Math.min(100, count - (p - 1) * 100)) }, (_, i) => comment((p - 1) * 100 + i + 1));
  let calls = [], failPage10 = 1, grow = 0;
  const api = (p) => {
    calls.push(p);
    const m = /page=(\d+)$/.exec(p);
    if (!m) return { json: { comments: count } };
    if (m[1] === "10" && failPage10-- > 0) return { error: "HTTP 502 page 10" };
    if (m[1] === "10" && grow-- > 0) count++;
    return { json: page(Number(m[1])) };
  };
  let r = fetchBoardTexts({ api });
  assert.equal(r.error, undefined, "one failed page is asked again");
  assert.equal(r.texts.at(-1), block);
  assert.equal(calls.filter((c) => c.endsWith("page=10")).length, 2);
  const out = [];
  failPage10 = 1;
  assert.equal(main(["send", "orchestrator", "probe"], { api, log: (l) => out.push(l), env: {} }), 0, out.join("\n"));
  assert.equal(out[0], "session_rot1", "send resolves past the page error");
  // A comment posted while page 10 is read: the page reads one long, the whole read starts over and resolves.
  count = 999; calls = []; failPage10 = 0; grow = 1;
  r = fetchBoardTexts({ api });
  assert.equal(r.error, undefined, "an outgrown read is re-read");
  assert.equal(r.texts.length, 1000);
  assert.equal(calls.filter((c) => c === `issues/${ORCH_ISSUE}`).length, 3, "count, (outgrown), count, count-after");
  // A page that errors twice is final: no third whole read; a Board that never stops growing gives up after 3 reads.
  calls = []; failPage10 = 2;
  assert.equal(fetchBoardTexts({ api }).error, "Board comment page 10: HTTP 502 page 10");
  assert.equal(calls.filter((c) => c.endsWith("page=10")).length, 2);
  calls = []; failPage10 = 0; grow = 99;
  assert.equal(fetchBoardTexts({ api }).error, "incomplete Board comment page 11", "the third read's error is returned");
  assert.equal(calls.filter((c) => c.endsWith("&page=1")).length, 3, "three whole reads, then the error");
});

test("rotation block: lineage and watch parse; a real 2026-12-01 block with notes keeps its trigger ids; depth 6 renders the fresh-root Needs line", () => {
  const { blocks, problems } = parseOrchestratorBlocks(fullBlock("session_s", "2026-12-01T16:41Z", "lineage: 6/8\nwatch: #7971, #7958\npredecessor: session_p\n"));
  assert.deepEqual(problems, []);
  assert.deepEqual([blocks[0].lineage, blocks[0].watch, blocks[0].predecessor], [{ depth: 6, cap: 8 }, [7971, 7958], "session_p"]);
  assert.equal(FRESH_ROOT_AT, 6);
  assert.equal(freshRootNeed(blocks[0]), "start a fresh orchestrator from claude.ai: lineage 6/8 (at 8 the platform refuses create_session, create_trigger and send_later); its prompt links the newest hand-off on #1780");
  assert.equal(freshRootNeed({ lineage: { depth: 5, cap: 8 } }), null);
  assert.equal(freshRootNeed({ lineage: null }), null, "no lineage line: unknown, no Needs line");
  assert.equal(lineageLine({ lineage: { depth: 2, cap: 8 } }), "lineage 2/8");
  const real = "```orchestrator\nsession: session_017YzwxwuLgCPdFKWcWqqGc5\naccount: brycejmurrin\nenv-role: orchestrator (fresh lineage, depth 0; started by Bryce from claude.ai)\ntriggers: trig_01VyfDa2VbPiUNec1ZbpN12p (:34 FULL), trig_01PrVns7ExDMeYiks6X2jy39 (:04 LIGHT)\nat: 2026-12-01T16:41Z\n```";
  const r = parseOrchestratorBlocks(real, loadRoles());
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.blocks[0].triggers, ["trig_01VyfDa2VbPiUNec1ZbpN12p", "trig_01PrVns7ExDMeYiks6X2jy39"]);
  assert.deepEqual(parseOrchestratorBlocks(fullBlock("session_s", "2026-12-01T16:41Z").replace("triggers: trig_a", "triggers: none — routines next")).blocks[0].triggers, [], "a first block before the routines exist");
  assert.deepEqual(parseOrchestratorBlocks(fullBlock("session_s", "2026-12-01T16:41Z", "lineage: deep\nwatch: soon\n")).problems,
    ['block 0: lineage "deep" is not <n>/8', 'block 0: watch "soon" lists no #n (write `watch: none` when empty)']);
});

test("lineage: live sessions under ANY orchestrator in the chain, across a broken parent chain (a fresh root)", () => {
  // root R → A → B (archived predecessors), then Bryce starts fresh root F: F has no parent, so children:true on F sees only f1.
  const texts = [fullBlock("session_A", "2026-12-01T08:00:00Z", "predecessor: session_R\n"), fullBlock("session_B", "2026-12-01T10:00:00Z"), fullBlock("session_F", "2026-12-01T16:41:00Z")];
  const sessions = [
    { id: "session_R", status: "archived" }, { id: "session_A", parent_session_id: "session_R", status: "archived" },
    { id: "session_B", parent_session_id: "session_A", status_bucket: "working" }, { id: "session_F", status_bucket: "working" },
    { id: "session_r1", parent_session_id: "session_R", status_bucket: "review_ready", title: "PR 7908" },
    { id: "session_a1", parent_session_id: "session_A", status_bucket: "SESSION_STATUS_BUCKET_WORKING", title: "ISSUE 7971" },
    { id: "session_a2", parent_session_id: "session_A", session_status: "SESSION_STATUS_ARCHIVED", status_bucket: "SESSION_STATUS_BUCKET_COMPLETED" },
    { id: "session_b1", parent_session_id: "session_B", status_bucket: "blocked" },
    { id: "session_f1", parent_session_id: "session_F", status_bucket: "working" },
    { id: "session_x", parent_session_id: "session_other", status_bucket: "working" },
  ];
  const rows = lineageSessions({ blocks: parseOrchestratorBlocks(texts).blocks, sessions });
  assert.deepEqual(rows.map((r) => [r.id, r.current, r.bucket]), [["session_r1", false, "review_ready"], ["session_a1", false, "working"], ["session_b1", false, "blocked"], ["session_f1", true, "working"]]);
  const out = [];
  const files = { b: JSON.stringify(texts), s: JSON.stringify({ data: sessions }) };
  assert.equal(main(["lineage", "--blocks", "b", "--sessions", "s"], { log: (l) => out.push(l), read: (f) => files[f] }), 0);
  assert.equal(out.at(-1), "= brief lineage — 4 live session(s) under the block chain, 3 under a predecessor (message them as the newest block's session_F)");
  assert.equal(out[0], "ORPHAN session_r1 review_ready parent session_R — PR 7908");
  assert.equal(main(["lineage", "--blocks", "b"], { log: () => {}, read: (f) => files[f] }), 2, "--sessions is required when none is saved");
  // Surface audit S6: a bare lineage reads scratch/orch/sessions.json like a bare reap.
  const saved = [];
  assert.equal(main(["lineage", "--blocks", "b"], { log: (l) => saved.push(l), read: (f) => ({ ...files, [REAP_SESSIONS]: files.s })[f] }), 0);
  assert.equal(saved[0], `note: sessions from ${REAP_SESSIONS} (pass --sessions <fresh list_sessions page> for the current state)`);
  assert.equal(saved.at(-1), out.at(-1));
});

// Host parity G2 (#7854): while the Board's newest marker is `hold-all:`, render prints TIP: paused naming it.
test("render: a standing HOLD ALL prints TIP: paused with the marker; --no-hold and an unreadable Board keep the spec's tip", () => {
  const hold = { id: 7, html_url: "https://x/issues/1780#issuecomment-7", body: "hold-all: since now" };
  const GREEN = { ...SPEC, tip: { state: "green", sha: "c1e4f959aaaa" } };
  const files = { "spec.json": JSON.stringify(GREEN) };
  const run = (argv, readHold) => { const out = []; const rc = main(argv, { log: (l) => out.push(l), read: (f) => files[f], listOpen: () => ({ json: [] }), readHold }); return [rc, out.join("\n")]; };
  let [rc, out] = run(["render", "--spec", "spec.json", "--no-dup"], () => hold);
  assert.equal(rc, 0, out);
  assert.match(lineOf(out, "TIP:"), /^TIP: paused( at \w+)? — HOLD ALL \(https:\/\/x\/issues\/1780#issuecomment-7\): push nothing until a hold-lifted: marker/);
  assert.match(out, /warning: HOLD ALL stands on Board #1780/);
  assert.deepEqual(lintBrief(splitLaunch(out.slice(out.indexOf(`${GREEN.kind} `))).brief), []);
  [rc, out] = run(["render", "--spec", "spec.json", "--no-dup", "--no-hold"], () => hold);
  assert.equal(lineOf(out, "TIP:"), "TIP: green at c1e4f959", "--no-hold skips the read");
  [rc, out] = run(["render", "--spec", "spec.json", "--no-dup"], () => { throw new Error("offline"); });
  assert.equal(rc, 0); assert.equal(lineOf(out, "TIP:"), "TIP: green at c1e4f959", "an unreadable Board keeps the tip");
  const paused = { ...SPEC, tip: { state: "paused", note: "own note" } };
  assert.equal(withHold(paused, hold), paused, "an already paused tip is left alone");
  assert.equal(withHold(GREEN, null), GREEN);
});
test("a string where a list is expected is a usage error naming the field, never a TypeError (#8055, #8046 addendum)", () => {
  const bad = { ...SPEC, humanSteps: "none predicted", report: "send_message on land" };
  const shape = specProblems(bad);
  assert.equal(shape.length, 2);
  assert.deepEqual(shape, ['humanSteps must be a list of strings (got string "none predicted"); e.g. "humanSteps": []',
    'report must be a list of strings (got string "send_message on land"); e.g. "report": ["…"]']);
  const out = [];
  const rc = main(["render", "--spec", "s.json", "--no-dup"], { log: (l) => out.push(l), read: () => JSON.stringify(bad), listOpen: () => ({ json: [] }) });
  assert.equal(rc, 2);
  assert.deepEqual(out.map((l) => l.split(" (")[0]), ["spec: humanSteps must be a list of strings", "spec: report must be a list of strings", "= brief spec-shape — 2 field(s) of the wrong shape"]);
  assert.deepEqual(specProblems({ ...SPEC, tip: "green" }), ['tip must be an object: { "state": "green"|"red"|"paused", "sha": "…", "note": "…" }']);
  assert.deepEqual(specProblems({ ...SPEC, owned: ["a", 3] }), ["owned must be a list of strings (an item is not a string)"]);
});

// send (#1780 c7405520684 rank 3; retro #8584 D2: a DONE reached a retired orchestrator 4 min after its rotation).
test("resolveRecipient: orchestrator and a retired orchestrator resolve to the newest block; others pass through", () => {
  const { blocks } = parseOrchestratorBlocks([block("session_old111", "2026-12-04T07:31:00Z"), block("session_new222", "2026-12-04T07:35:00Z")]);
  assert.equal(resolveRecipient("orchestrator", blocks).session, "session_new222");
  const retired = resolveRecipient("session_old111", blocks);
  assert.equal(retired.session, "session_new222");
  assert.match(retired.why, /session_old111 is a retired orchestrator/);
  assert.equal(resolveRecipient("session_sentinel9", blocks).session, "session_sentinel9", "a non-orchestrator session is sent as given");
  assert.equal(resolveRecipient("orchestrator", []).code, "no-orchestrator");
  assert.equal(resolveRecipient("bob", blocks).code, "usage");
});

test("CLI send: prints the resolved id, the call and the message; --json the send_message args", () => {
  const blocksText = [block("session_old111", "2026-12-04T07:31:00Z"), block("session_new222", "2026-12-04T07:35:00Z")].join("\n");
  const run = (args) => { const out = []; const rc = main(["send", ...args, "--blocks", "b"], { log: (l) => out.push(l), read: () => blocksText, api: () => { throw new Error("no network"); } }); return [rc, out]; };
  const [rc, out] = run(["session_old111", "DONE", "#8601", "land", "added"]);
  assert.equal(rc, 0);
  assert.equal(out[0], "session_new222");
  assert.match(out[1], /^= brief send session_new222 — session_old111 is a retired orchestrator/);
  assert.equal(out[2], "DONE #8601 land added");
  const [rcJ, outJ] = run(["orchestrator", "UNOWNED #8601 abc1234", "--json"]);
  assert.equal(rcJ, 0);
  assert.deepEqual(JSON.parse(outJ[0]), { session_id: "session_new222", message: "UNOWNED #8601 abc1234" });
  assert.equal(run(["orchestrator"])[0], 2, "no message is usage");
  assert.equal(out[1], "= brief send session_new222 — session_old111 is a retired orchestrator; its successor (block at 2026-12-04T07:35:00Z) [source: board]; call send_message {session_id: \"session_new222\"} with the message below", "the send line names the source it used");
});

// Retro R10 A4 (#13426): a Board with no complete orchestrator record still resolves, through the one fallback.
test("CLI send orchestrator: no complete record falls back to the newest block naming a session, and says so", () => {
  const partial = (session, at) => `handoff\n\n\`\`\`orchestrator\nsession: ${session}\nat: ${at}\n\`\`\`\n`;
  const text = [partial("session_old111", "2026-12-17T18:00:00Z"), partial("session_new222", "2026-12-17T18:30:00Z")].join("\n");
  const run = (args) => { const out = []; const rc = main(["send", ...args, "--blocks", "b"], { log: (l) => out.push(l), read: () => text, api: () => { throw new Error("no network"); } }); return [rc, out]; };
  const [rc, out] = run(["orchestrator", "UNOWNED #1 abc1234"]);
  assert.equal(rc, 0, out.join("\n"));
  assert.equal(out[0], "session_new222");
  assert.equal(out[1], "= brief send session_new222 — the newest block naming a session (block at 2026-12-17T18:30:00Z); no complete orchestrator record routes for this account, so confirm the session is live (get_session) before send_message [source: fallback]; call send_message {session_id: \"session_new222\"} with the message below", "names the fallback source and the get_session check");
  assert.deepEqual(JSON.parse(run(["orchestrator", "x", "--json"])[1][0]), { session_id: "session_new222", message: "x" }, "--json stays the send_message args alone");
  assert.equal(fallbackOrchestrator([partial("session_a1b2c3", "not a time")]), null, "no timestamp: no fallback");
  assert.equal(fallbackOrchestrator([partial("session_a1b2c3", "2026-12-17T18:00:00Z")], ["mallory"]), null, "an untrusted author never routes");
  const empty = []; assert.equal(main(["send", "orchestrator", "x", "--blocks", "b"], { log: (l) => empty.push(l), read: () => "no blocks", api: () => { throw new Error("no network"); } }), 1);
  assert.equal(empty[0], "= brief no-orchestrator — no ```orchestrator block with a session on #1780");
});

// #8584 B2 (the adoption line) and B3 (a count-first step outside js/).
const CONT = {
  kind: "CONTINUE PR", number: 8526, role: "worker", task: "sync and land", scope: "ONE PR",
  owned: ["tools/ci/brief.mjs"], forbidden: [], stopAt: "start+150k", tip: { state: "green", sha: "c8eca723aa" },
};

test("B2: the CONTINUE brief prints the adoption line, and ADOPT_RE reads its PR and owner once filled in", () => {
  const b = renderBrief({ ...CONT, head: "bf258191deadbeef" });
  const adopt = lineOf(b, "ADOPT:");
  assert.ok(adopt, "a CONTINUE PR brief carries an ADOPT: line");
  // Retro R10 A1 (#13426): the line names the one adopt command and never tells the worker to hand-post the comment.
  // Exact: it names `gh-body.mjs --adopt --pr 8526 --lease 4h`, re-reads a moved head (pr-line.mjs 8526), no "post exactly".
  assert.equal(adopt, "ADOPT: unless the newest adoption comment on PR #8526 is already yours, run `node tools/ci/gh-body.mjs --adopt --pr 8526 --lease 4h` (off Claude add `--owner <host>:<id>`): it writes your lease, then posts the `adopts PR #8526 — <owner> head bf25819` comment itself; never hand-post that comment; a head other than bf25819 means the PR moved: re-read it with `node tools/ci/pr-line.mjs 8526`");
  const shown = /`(adopts PR [^`]+)`/.exec(adopt)[1];
  assert.equal(shown, "adopts PR #8526 — <owner> head bf25819");
  const m = ADOPT_RE.exec(shown.replace("<owner>", "cloud:session_01X"));
  assert.deepEqual([m[1], m[2]], ["8526", "cloud:session_01X"]);
  assert.equal(lineOf(renderBrief(CONT), "ADOPT:").includes("head <head sha7>"), true, "no head in the spec: a placeholder");
  assert.equal(lineOf(renderBrief({ ...CONT, kind: "ISSUE" }), "ADOPT:"), undefined, "only a CONTINUE PR adopts");
  assert.deepEqual(lintBrief(b), [], "the rendered brief lints clean");
});

test("B2: adoptLine is the shape ADOPT_RE reads; lint refuses the sha-before-dash shape from the retro", () => {
  const m = ADOPT_RE.exec(adoptLine(8428, "cloud:session_A", "bf258191"));
  assert.deepEqual([m[1], m[2]], ["8428", "cloud:session_A"]);
  const ok = renderBrief(CONT);
  const bad = `${ok}\nFirst: comment adopts PR #8428 at head bf258191 — cloud:session_A (orchestrator CONTINUE)`;
  const miss = lintBrief(bad);
  assert.ok(miss.some((x) => x.includes("adopts PR #8428 — <host>:<session id>")), miss.join("\n"));
  assert.ok(!ADOPT_RE.test("adopts PR #8428 at head bf258191 — cloud:session_A"), "why: ADOPT_RE cannot read that shape");
});

test("B3: the FIRST STEP follows the scope: lsp for js/ or no path, grep outside js/, both when mixed", () => {
  const isDir = (seg) => ["js", "tools", "tests", ".claude"].includes(seg);
  const line = (over) => countFirstLine({ role: "pr-reviewer", scope: "", owned: [], task: "", ...over }, isDir);
  assert.equal(line({}), COUNT_FIRST, "no path named: unchanged");
  assert.equal(line({ owned: ["js/core/log.js"] }), COUNT_FIRST);
  assert.equal(line({ scope: "tools/ci merge-train", owned: ["tools/ci/merge-train.mjs"] }), COUNT_FIRST_GREP);
  assert.equal(line({ owned: ["js/core/log.js", "tools/ci/brief.mjs"] }), COUNT_FIRST_MIXED);
  assert.equal(line({ task: "review and/or fix" }), COUNT_FIRST, "a slash that names no repo dir is no path");
  assert.deepEqual(scopePaths({ scope: "the .claude/skills/steward/ refs", owned: [] }, isDir), [".claude/skills/steward/"]);
  assert.deepEqual([COUNT_FIRST_GREP, COUNT_FIRST_MIXED, COUNT_FIRST].map((l) => [l.includes("grep -rnw"), l.includes("lsp {op")]),
    [[true, false], [true, true], [false, true]], "outside js/ apex-lsp answers `symbol not found`");
  const b = renderBrief({ ...CONT, kind: "ISSUE", role: "pr-reviewer", owned: ["tools/ci/merge-train.mjs"] });
  assert.equal(lineOf(b, "FIRST STEP:"), COUNT_FIRST_GREP, "renderBrief uses the real repo dirs");
});

// ── #9189 (from #9173 F4, F5, F8): the LAUNCH block carries the repository and the report tool; admit 0 is a gate ──
const launchOf = (spec) => splitLaunch(renderBrief(spec)).launch;

test("F4: every LAUNCH block carries source_url (ISSUE and CONTINUE alike), source_revision when a non-CONTINUE spec names a branch; an empty sourceUrl is refused", () => {
  for (const spec of [KIND_SPECS.ISSUE, KIND_SPECS["CONTINUE PR"]]) {
    assert.equal(lineOf(launchOf(spec), "  source_url:"), `  source_url: ${REPO_URL}`, spec.kind);
    assert.equal(lineOf(splitLaunch(renderBrief(spec)).brief, "  source_url:"), undefined, "metadata, not sent text");
  }
  assert.equal(REPO_URL, "https://github.com/brycejmurrin/f1-game");
  assert.equal(lineOf(launchOf({ ...KIND_SPECS.ISSUE, branch: "claude/x-1" }), "  source_url:"), `  source_url: ${REPO_URL} · source_revision claude/x-1`);
  const URL_PROBLEM = `sourceUrl must be a GitHub repository URL (default ${REPO_URL}); a launch without one has no checkout (#9189 F4)`;
  for (const sourceUrl of ["", null]) assert.deepEqual(specProblems({ ...SPEC, sourceUrl }), [URL_PROBLEM], String(sourceUrl));
  assert.deepEqual(specProblems({ ...SPEC, branch: "a b" }), ["branch must be a branch name (create_session source_revision; a CONTINUE PR's STATE fetch line)"]);
});

test("#12831 (#12724 fix A): a CONTINUE PR boots on the deploy tip (no source_revision); its STATE names the branch to fetch", () => {
  const cont = { ...KIND_SPECS["CONTINUE PR"], branch: "codex/old-1", state: "labels bug" };
  const args = launchArgs(cont, "t", renderBrief(cont), { roles: loadRoles() });
  assert.equal("source_revision" in args, false, "create_session gets no source_revision");
  assert.equal(sourceRevision(cont), null);
  const fetchLine = "git fetch origin codex/old-1 && git switch codex/old-1";
  const { brief, launch } = splitLaunch(renderBrief(cont));
  assert.ok(lineOf(brief, "STATE:").startsWith("STATE: labels bug; you boot on the deploy tip: "), lineOf(brief, "STATE:"));
  assert.ok(lineOf(brief, "STATE:").includes(`\`${fetchLine}\``), "the fetch command, verbatim");
  assert.equal(lineOf(launch, "  source_url:"), `  source_url: ${REPO_URL} · deploy tip (no source_revision; STATE names the branch)`);
  const bare = { ...KIND_SPECS["CONTINUE PR"], branch: "codex/old-1" };
  delete bare.state;
  assert.equal(lineOf(renderBrief(bare), "STATE:"), `STATE: ${continueFetch(bare)}`, "a STATE line even when the spec has none");
  assert.equal(renderBrief(KIND_SPECS["CONTINUE PR"]).includes("git fetch origin"), false, "no branch: no fetch clause");
  for (const kind of ["ISSUE", "DEPLOY-RED"]) {
    const spec = { ...(KIND_SPECS[kind] || { ...SPEC, kind }), branch: "claude/x-1" };
    assert.equal(launchArgs(spec, "t", renderBrief(spec), { roles: loadRoles() }).source_revision, "claude/x-1", `${kind} unchanged`);
    assert.equal(continueFetch(spec), null, kind);
  }
});

test("F8: routine launches carry send_message; a protected edit has only an attended handoff", () => {
  assert.deepEqual(EXTRA_ALLOWED_TOOLS, ["mcp__claude-code-remote__send_message"]);
  for (const spec of Object.values(KIND_SPECS)) assert.equal(lineOf(launchOf(spec), "  extra_allowed_tools:"), '  extra_allowed_tools: ["mcp__claude-code-remote__send_message"]', spec.kind);
  const protectedSpec = { ...SPEC, owned: [".claude/hooks/x.py", "tools/ci/brief.mjs"], new: [".claude/hooks/x.py"] };
  const { brief, launch } = splitLaunch(renderBrief(protectedSpec));
  assert.equal(lineOf(brief, "ATTENDED:"), "ATTENDED: .claude/hooks/x.py. You are Bryce's attended session: make this edit yourself; Bryce taps config-ok on the PR.");
  assert.ok(!brief.includes("ATTENDED ONLY"), "no hand-it-on tail (#12302)");
  assert.equal(launch, "");
  const out = [];
  const run = (extra) => main(["render", "--spec", "s.json", ...extra], { read: () => JSON.stringify(protectedSpec), log: (l) => out.push(l) });
  assert.equal(run([]), 2);
  assert.equal(lineOf(out.pop(), "= brief "), "= brief attended-required — protected edits need an attended session; use --attended to prepare a handoff, or assign read-only research");
  assert.equal(run(["--attended"]), 0);
  assert.equal(splitLaunch(out.pop()).launch, "");
  assert.deepEqual(attendedPaths(["./.claude/hooks/x.py", "tools/ci/brief.mjs"]), [".claude/hooks/x.py"]);
  assert.deepEqual(attendedPaths(["tools/ci/../ci/merge-gate.mjs"]), ["tools/ci/merge-gate.mjs"]);
  assert.ok(attendedPaths([".claude/hooks"]).length > 0);
  assert.ok(attendedPaths(["tools/ci/merge-*.mjs"]).includes("tools/ci/merge-gate.mjs"));
  assert.ok(attendedPaths([".claude/h*/brand-new-hook.sh"]).length > 0);
  const paths = [".claude/hooks/x.py", ".claude/settings.json", "tools/ci/merge-gate.mjs", "tools/ci/brief.mjs", "js/core/log.js"];
  assert.deepEqual(attendedPaths(paths), paths.filter(isProtectedConfigPath), "merge-gate's predicate, never a copied regex");
});

test("#12302: an attended brief tells its reader to make the PROTECTED edit, never to stop on it or hand it on", () => {
  const spec = { ...SPEC, owned: ["tools/ci/merge-gate.mjs"], stopAndTell: DEFAULT_STOP };
  const { brief, launch } = splitLaunch(renderBrief(spec, undefined, { attended: true }));
  const lines = brief.split("\n");
  assert.equal(lines[0], ATTENDED_HEADER, "line 1 names Bryce's attended session");
  assert.ok(ATTENDED_HEADER.length <= 240, `${ATTENDED_HEADER.length} chars`);
  assert.ok(!lines.includes(BRIEF_HEADER), "not a launch brief from the orchestrator");
  assert.match(ATTENDED_HEADER, /Make that edit yourself; do not propose it/);
  assert.equal(lineOf(brief, "STOP AND TELL ME:"), "STOP AND TELL ME: the Done-when cannot be met inside OWNED: send the facts, change nothing");
  assert.ok(!lineOf(brief, "STOP AND TELL ME:").includes("PROTECTED_CONFIG_PATH"), "the default stop loses its PROTECTED clause");
  assert.ok(!lineOf(brief, "FORBIDDEN:").includes("without Bryce's tap"), "FORBIDDEN does not forbid the OWNED PROTECTED edit");
  assert.equal(lineOf(brief, "HUMAN STEPS:"), "HUMAN STEPS: PROTECTED (tools/ci/merge-gate.mjs): make the edit; Bryce's own config-ok tap on the PR covers it (#12302)");
  assert.ok(!brief.includes("propose the change"), "no line tells the reader to propose instead of edit");
  assert.equal(lineOf(brief, "ATTENDED:"), "ATTENDED: tools/ci/merge-gate.mjs. You are Bryce's attended session: make this edit yourself; Bryce taps config-ok on the PR.");
  assert.equal(launch, "");
  const custom = splitLaunch(renderBrief({ ...spec, stopAndTell: "a collision with #1" }, undefined, { attended: true })).brief;
  assert.equal(lineOf(custom, "STOP AND TELL ME:"), "STOP AND TELL ME: a collision with #1", "other stop text is kept");
  const routine = splitLaunch(renderBrief({ ...SPEC, stopAndTell: DEFAULT_STOP })).brief;
  assert.equal(routine.split("\n")[0], BRIEF_HEADER, "a routine brief is unchanged");
  assert.equal(lineOf(routine, "STOP AND TELL ME:"), `STOP AND TELL ME: ${DEFAULT_STOP}`);
});

test("F5: admit 0 refuses an ISSUE or a non-red CONTINUE (exit 2, the reason), an admitOverride renders with its line, DEPLOY-RED never waits", () => {
  const files = {};
  const read = (f) => { if (!(f in files)) throw new Error(`ENOENT ${f}`); return files[f]; };
  const run = (spec, argv, env = {}) => { files["s.json"] = JSON.stringify(spec); const out = []; const rc = main(["render", "--spec", "s.json", "--no-dup", "--no-hold", ...argv], { log: (l) => out.push(l), read, env }); return [rc, out.join("\n")]; };
  for (const spec of [KIND_SPECS.ISSUE, KIND_SPECS["CONTINUE PR"]]) {
    const [rc, out] = run(spec, ["--admit", "0"]);
    assert.equal(rc, 2, spec.kind);
    assert.equal(out.split("\n").at(-1), admitRefusal(spec, 0), "the reason is the last line");
    assert.equal(admitRefusal(spec, 0).startsWith("= brief admit-refused — status-board reads admit 0"), true);
    assert.equal(lineOf(out, "STOP AT:"), undefined, "a refused launch prints no brief");
  }
  const over = { words: "Handle all that you can", at: "2026-12-08T00:55:00Z" };
  let [rc, out] = run({ ...SPEC, admitOverride: over }, ["--admit=0"]);
  assert.equal(rc, 0, out);
  assert.equal(lineOf(out, "  admit override"), `  admit override (Bryce's words, ${over.at}): "${over.words}"`);
  assert.equal(lineOf(out, "warning: status-board"), `warning: status-board reads admit 0; launching on Bryce's override (${over.at})`);
  assert.equal(run(KIND_SPECS["DEPLOY-RED"], ["--admit", "0"])[0], 0, "DEPLOY-RED is never refused");
  assert.equal(run({ ...KIND_SPECS.TASK, slug: "triage-ci", role: "triage" }, ["--admit", "0"])[0], 0, "a read-only TASK is not a worker (an intake TASK: #10511 H8-2)");
  assert.equal(run({ ...KIND_SPECS["CONTINUE PR"], redFix: true }, ["--admit", "0"])[0], 0, "a red-fix CONTINUE goes");
  assert.equal(run(SPEC, ["--admit", "admit 2 (5.1 merges/h over 6 h, 3 landing, 4 active drafts)"])[0], 0, "status-board's pasted line");
  assert.equal(run(SPEC, [], { APEX_ADMIT: "0" })[0], 2, "APEX_ADMIT");
  assert.equal(run(SPEC, [])[0], 0, "no admit given: nothing is read, nothing blocks");
  assert.equal(run(SPEC, ["--admit", "lots"])[0], 2, "an unreadable admit is a usage error");
  assert.deepEqual([admitArg(["--admit", "admit 0 (x)"]), admitArg([]), admitArg(["--admit=3"])], [0, null, 3]);
  assert.equal(admitRefusal(SPEC, 1), null);
  assert.deepEqual(specProblems({ ...SPEC, redFix: true }), ["redFix must be true or false, and true only on a CONTINUE PR that fixes a red"]);
  assert.deepEqual(specProblems({ ...SPEC, admitOverride: { words: "go" } }), ['admitOverride must quote Bryce: { "words": "<his words>", "at": "<time>" }']);
});

test("#15511: a finisher CONTINUE PR with its finishLine renders at admit 0; no line, an ISSUE or a TASK is refused", () => {
  const run = (spec) => { const out = []; const rc = main(["render", "--spec", "s.json", "--no-dup", "--no-hold", "--admit", "0"], { log: (l) => out.push(l), read: () => JSON.stringify(spec), env: {} }); return [rc, out.join("\n")]; };
  const cont = KIND_SPECS["CONTINUE PR"], left = "sync, then the ready flip";
  let [rc, out] = run({ ...cont, finisher: true, finishLine: left });
  assert.equal(rc, 0, out);
  assert.equal(lineOf(out, "  finisher"), `  finisher (frees a slot, passes admit 0): ${left}`);
  [rc, out] = run({ ...cont, finisher: true });
  assert.equal(rc, 1, out);
  assert.equal(lineOf(out, "spec: finisher"), "spec: finisher: true needs finishLine: one line naming what is left to do on the PR (a sync, a re-record, the ready flip)");
  assert.equal(lineOf(out, "STOP AT:"), undefined, "a refused launch prints no brief");
  for (const kind of ["ISSUE", "TASK"]) {
    [rc, out] = run({ ...KIND_SPECS[kind], finisher: true, finishLine: left });
    assert.equal(rc, 1, kind);
    assert.equal(lineOf(out, "spec: finisher"), "spec: finisher must be true or false, and true only on a CONTINUE PR that finishes an open PR whose owner is gone", kind);
  }
  for (const plain of [cont, { ...cont, finisher: false }]) assert.equal(run(plain)[0], 2, "a plain CONTINUE still waits");
  for (const bad of ["", "two\nlines", 3]) assert.equal(specProblems({ ...cont, finisher: true, finishLine: bad }).length, 1, String(bad));
  assert.equal(specProblems({ ...cont, finishLine: left }).length, 1, "finishLine without finisher");
});

test("#10511 H8-2: at 30 open batches the gate refuses a planner TASK and admits it with a counted override", () => {
  const files = {};
  const read = (f) => { if (!(f in files)) throw new Error(`ENOENT ${f}`); return files[f]; };
  let open = 30;
  const api = (p) => (p.startsWith("issues?labels=batch") ? { json: Array.from({ length: open }, (_, i) => ({ number: i })) } : { error: `unexpected ${p}` });
  const run = (spec, argv) => { files["s.json"] = JSON.stringify(spec); const out = []; const rc = main(["render", "--spec", "s.json", "--no-dup", "--no-hold", ...argv], { log: (l) => out.push(l), read, api, env: {} }); return [rc, out.join("\n")]; };
  const planner = { ...KIND_SPECS.TASK, slug: "plan-tooling-10241", role: "planner" };
  let [rc, out] = run(planner, ["--admit", "2"]);
  assert.equal(rc, 2, out);
  assert.equal(out.split("\n").at(-1), admitRefusal(planner, 2, { openBatches: 30 }));
  assert.equal(out.split("\n").at(-1).split(" (D-059")[0], "= brief intake-paused — 30 open `batch` issues");
  const over = { words: "plan it anyway, up to 4 batches", at: "2026-12-10T20:00:00Z" };
  [rc, out] = run({ ...planner, admitOverride: over }, ["--admit", "2"]);
  assert.equal(rc, 0, out);
  assert.equal(lineOf(out, "warning: 30 open batches"), `warning: 30 open batches (D-059 intake pause); launching on Bryce's override (${over.at}), up to 4 batches`);
  assert.equal(run(KIND_SPECS.TASK, ["--admit", "2"])[0], 2, "a hunter waits too");
  assert.equal(run({ ...KIND_SPECS.TASK, slug: "triage-ci", role: "triage" }, ["--admit", "2"])[0], 0, "a non-intake TASK never waits");
  assert.equal(run(planner, [])[0], 2, "D-#13312: no --admit still reads the count and waits");
  open = 29;
  assert.equal(run(planner, ["--admit", "2"])[0], 0, "under 30 the planner goes");
  assert.equal(run(planner, [])[0], 0, "under 30 with no --admit too");
  assert.equal(isIntakeTask({ kind: "TASK", role: "code-hunter" }), true);
  assert.equal(isIntakeTask({ kind: "ISSUE", role: "planner" }), false);
});

test("#13312 D-#13312: the intake gate fails closed — read on every render, an unread count refuses, an override must name a count", () => {
  const files = {};
  const read = (f) => { if (!(f in files)) throw new Error(`ENOENT ${f}`); return files[f]; };
  let open = 30, reads = 0;
  const api = (p) => { if (!p.startsWith("issues?labels=batch")) return { error: `unexpected ${p}` }; reads++; return open == null ? { error: "HTTP 502" } : { json: Array.from({ length: open }, (_, i) => ({ number: i })) }; };
  const run = (spec, argv = []) => { files["s.json"] = JSON.stringify(spec); const out = []; const rc = main(["render", "--spec", "s.json", "--no-dup", "--no-hold", ...argv], { log: (l) => out.push(l), read, api, env: {} }); return [rc, out.join("\n")]; };
  const hunter = KIND_SPECS.TASK;
  // 1. a hunter render with no --admit and 30 open batches exits 2
  let [rc, out] = run(hunter);
  assert.equal(rc, 2, out);
  assert.equal(reads, 1, "the count is read without --admit");
  assert.equal(out.split("\n").at(-1), admitRefusal(hunter, null, { openBatches: 30 }));
  assert.equal(lineOf(out, "STOP AT:"), undefined, "a refused launch prints no brief");
  // 2. an unread count exits 2 (never a warning and a launch)
  open = null;
  [rc, out] = run(hunter);
  assert.equal(rc, 2, out);
  assert.equal(out.split("\n").at(-1), admitRefusal(hunter, null, { openBatches: null }));
  assert.equal(out.split("\n").at(-1).startsWith("= brief intake-unread — "), true);
  assert.equal(run(hunter, ["--admit", "3"])[0], 2, "unread with --admit too");
  assert.equal(run({ ...hunter, admitOverride: { words: "go, up to 2 batches", at: "2026-12-17T19:27:00Z" } })[0], 2, "an override does not lift an unread count");
  // 3. an override with no count exits 2; the same override with a count passes
  open = 30;
  const at = "2026-12-17T19:27:00Z";
  [rc, out] = run({ ...hunter, admitOverride: { words: "hunt js/race", at } });
  assert.equal(rc, 2, out);
  assert.equal(out.split("\n").at(-1), OVERRIDE_UNCOUNTED);
  [rc, out] = run({ ...hunter, admitOverride: { words: "hunt js/race, up to 3 batches", at } });
  assert.equal(rc, 0, out);
  assert.equal(run({ ...hunter, admitOverride: { words: "hunt js/race", at, count: 3 } })[0], 0, "count: N names it too");
  open = 4;
  assert.equal(run({ ...hunter, admitOverride: { words: "hunt js/race", at } })[0], 2, "uncounted refuses under the pause as well");
  assert.equal(run(hunter)[0], 0, "under the pause with no override the hunter goes");
  // the worker admit-0 override needs no count; a non-intake TASK reads nothing
  reads = 0;
  assert.equal(run({ ...SPEC, admitOverride: { words: "Handle all that you can", at } }, ["--admit", "0"])[0], 0);
  assert.equal(run({ ...hunter, slug: "triage-ci", role: "triage" })[0], 0);
  assert.equal(reads, 0, "only an intake TASK reads the count");
  assert.deepEqual([overrideCount({ words: "up to 12 batches", at }), overrideCount({ words: "Up to 1 new batch", at }), overrideCount({ words: "go", at }), overrideCount({ words: "go", at, count: 0 }), overrideCount({ words: "up to 3 batches" })], [12, 1, null, null, null]);
});

// ── #8584 B1 (orchestrator pick 2026-12-08 00:55Z): the wave's one standing sync worker: a `sync` fleet role on sonnet in the worker environment, a SYNC launch brief, and the `SYNC #<n>` message ──
const SYNC_SPEC = { kind: "SYNC", number: 9336, head: "abcdef1234", role: "sync", task: "sync the land PRs the orchestrator sends",
  scope: "one PR at a time", owned: ["the PR's branch"], stopAt: "start+150k", tip: { state: "green", sha: "e2d5c439" } };
const missing = (text, subs) => subs.filter((x) => !String(text).includes(x));
const runSync = (argv, live = { error: "no live read in this test" }) => { const out = []; const rc = main(argv, { log: (l) => out.push(l), listOpen: () => ({ json: [] }), readHold: () => null, readSync: () => live }); return [rc, out.join("\n")]; };

test("fleet roles: every account has a `sync` role in the worker environment on sonnet, escalating to Sonnet first and Opus only after a Sonnet hand-back (Retro J2)", () => {
  const j = JSON.parse(read("tests/data/fleet-roles.json"));
  for (const [k, a] of Object.entries(j.accounts)) {
    const sync = a.roles.sync;
    assert.ok(sync, `${k}: sync role`);
    assert.equal(sync.env, "worker", `${k}: the sync worker runs where workers run, never the orchestrator's environment`);
    assert.equal(sync.model, "sonnet", `${k}: B1 addendum`);
    const esc = String(sync.escalate);
    assert.equal(esc.slice(0, 12), "sonnet first", `${k}: a hand-back goes to a Sonnet CONTINUE PR first (#13548)`);
    assert.ok(esc.indexOf("Sonnet CONTINUE PR") < esc.indexOf("opus"), `${k}: sonnet is named before opus`);
    assert.deepEqual(missing(esc, ["only if that Sonnet session hands back", "never re-enters the sync queue"]), [], k);
    assert.equal(sync.id, undefined, `${k}: one id per environment: sync borrows the worker's`);
    assert.deepEqual(findEnvLiterals(JSON.stringify(sync)), [], k);
    const r = roleEnv("sync", a.roles);
    assert.deepEqual([r.role, r.id, r.name, r.model], ["sync", a.roles.worker.id, a.roles.worker.name, "sonnet"], k);
    // #12728 (Bryce 2026-12-16): the groomer runs on sonnet, the retro on the inherited model, both in the worker env.
    // #13992 (#12986 R1): skill fleet lists hunter as a role, so `brief.mjs role hunter` resolves to the worker env.
    for (const [role, model] of [["groomer", "sonnet"], ["retro", "inherited"], ["hunter", "inherited"]]) {
      const g = roleEnv(role, a.roles);
      assert.deepEqual([g?.role, g?.id, g?.model], [role, a.roles.worker.id, model], `${k}: ${role}`);
    }
  }
  const roles = loadRoles();
  assert.equal(roleEnv("nobody", roles), null);
  assert.equal(roleEnv("sync", { sync: { env: "nobody" } }), null, "a role whose env is unknown does not resolve");
  assert.equal(roleEnv("worker", roles).model, undefined, "a plain role carries no model: launches stay inherited");
});

test("render SYNC: steward line, ADOPT, STANDING and ESCALATE lines; sync-worker tag, worker environment, sonnet; lints clean", () => {
  assert.deepEqual(specProblems(SYNC_SPEC), []);
  const { brief, launch } = splitLaunch(renderBrief(SYNC_SPEC));
  assert.equal(brief.split("\n")[1], `SYNC 9336 for the orchestrator (${ORCH_ADDRESS}). ${STEWARD_LINE}`);
  const adopt = lineOf(brief, "ADOPT:");
  assert.equal(adopt, "ADOPT: unless the newest adoption comment on PR #9336 is already yours, run `node tools/ci/sync-step.mjs --pr 9336 --adopt` (off Claude add `--owner <host>:<id>`): it writes your lease, then posts the `adopts PR #9336 — <owner> head abcdef1` comment itself; never hand-post that comment; a head other than abcdef1 means the PR moved: re-read it with `node tools/ci/pr-line.mjs 9336`", "names sync-step --adopt, never a hand-posted comment");
  assert.equal(ADOPT_RE.exec(/`(adopts PR [^`]+)`/.exec(adopt)[1].replace("<owner>", "cloud:s1")) != null, true, "the adoption line is the shape ADOPT_RE reads");
  assert.equal(lineOf(brief, "STANDING:"), STANDING_LINE);
  assert.deepEqual(missing(STANDING_LINE, ["SYNC #<n>", "references/sync-worker.md"]), []);
  assert.deepEqual(missing(lineOf(brief, "ESCALATE:"), ["sonnet first", "Sonnet CONTINUE PR"]), []);
  assert.deepEqual(lintBrief(brief), []);
  const roles = loadRoles();
  assert.equal(launch.split("\n")[1], `  env: sync ("${roles.worker.name}") · permission_mode auto · tags ["${SYNC_TAG}"]`);
  assert.equal(launch.split("\n")[2], "  model: sonnet (create_session model)");
  assert.equal(modelOf(SYNC_SPEC, roleEnv("sync", roles)), "sonnet");
  assert.equal(modelOf({ ...SYNC_SPEC, model: "opus" }, roleEnv("sync", roles)), "opus", "the spec's model still wins");
  assert.equal(lineOf(renderBrief({ ...SYNC_SPEC, kind: "ISSUE" }), "STANDING:"), undefined, "only a SYNC launch is standing");
});

test("SYNC spec refusals: a merged report moment, a cheaper model on a non-sync role without a modelWhy", () => {
  assert.deepEqual(missing(specProblems({ ...SYNC_SPEC, report: ["merged"] }).join(), ["merged"]), []);
  assert.deepEqual(missing(specProblems({ ...SYNC_SPEC, env: "worker", role: "worker", model: "sonnet" }).join(), ['model "sonnet" needs modelWhy']), []);
  assert.deepEqual(specProblems({ ...SYNC_SPEC, env: "worker", role: "worker", model: "sonnet", modelWhy: "a sync on the worker role" }), [], "any role on sonnet with a why (#10182)");
  assert.deepEqual(specProblems({ ...SYNC_SPEC, env: "worker" }), [], "role sync may run sonnet named explicitly");
});

test("dup SYNC: any live sync worker is found by its tag, whatever PR it started on, and the hint names `brief.mjs sync`", () => {
  assert.equal(sessionTag("SYNC", 1), SYNC_TAG);
  const sessions = [{ id: "s1", title: "SYNC 9001", tags: [SYNC_TAG], status_bucket: "working" }, { id: "s2", title: "x", tags: [SYNC_TAG], archived: true }];
  const d = duplicates({ kind: "SYNC", number: 9336, sessions });
  assert.equal(d.length, 1);
  assert.equal(d[0].slice(0, 15), "live session s1");
  assert.equal(d[0].split(" message it instead of launching ")[1], "(`brief.mjs sync 9336` prints the `SYNC #9336` message)");
  assert.equal(runSync(["dup", "--sync", "9336"])[0], 0);
  assert.equal(runSync(["dup", "--sync", "x"])[0], 2);
});

test("sync message: only a needs-sync sync verdict; the first line is `SYNC #<n>`; the ADOPT line names sync-step --adopt", () => {
  const m = syncMessage({ number: 9336, head: "abcdef1234", verdict: "conflict", branch: "claude/x" });
  const [first, second] = m.text.split("\n");
  assert.equal(first, "SYNC #9336 — head abcdef1 · needs-sync conflict · branch claude/x");
  assert.equal(second, `ADOPT: run \`node tools/ci/sync-step.mjs --pr 9336 --adopt\` (it posts the adoption and writes your lease unless the newest adoption is already yours; never hand-post it); then skill \`steward\` references/sync-worker.md §Per PR; report \`UNOWNED #9336 <head7>\` or \`HANDBACK #9336 <why>\` (send_message to ${MESSAGE_TARGET}; ${NO_PARENT}).`, "names sync-step --adopt, never a hand-posted comment");
  assert.deepEqual(missing(second, ["UNOWNED #9336 <head7>", "HANDBACK #9336 <why>"]), []);
  for (const v of SYNC_VERDICTS) assert.ok(syncMessage({ number: 1, head: "abcdef1", verdict: v }).text, v);
  const errs = [...["tip-red", "no", undefined].map((v) => [syncMessage({ number: 1, head: "abcdef1", verdict: v }).error, "--verdict"]),
    [syncMessage({ number: 1, verdict: "conflict" }).error, "--head"], [syncMessage({ number: "x", head: "abcdef1", verdict: "conflict" }).error, "PR number"]];
  assert.deepEqual(errs.filter(([e, want]) => missing(e, [want]).length), []);
  let [rc, out] = runSync(["role", "sync"]);
  assert.equal(rc, 0, out);
  assert.equal(out.split("\n")[0], loadRoles().worker.id);
  assert.deepEqual(missing(out, ["model sonnet"]), []);
});

test("docs: the orchestrator brief names the sync role and its message; fleet references/sync.md is the protocol's one home (Retro I3)", () => {
  const ob = read(".claude/skills/dispatcher/references/orchestrator-brief.md");
  assert.deepEqual(missing(ob, ["**Sync**", "`SYNC #<n>`", "brief.mjs sync"]), []);
  const sync = read(".claude/skills/fleet/references/sync.md");
  assert.deepEqual(missing(sync, ["## Per PR", "## Between messages", "## Hand back", "sync-step.mjs --pr <n> --all", "`conflict-resolver`"]), []);
  const pointer = read(".claude/skills/steward/references/sync-worker.md");
  const shape = { links: pointer.includes("(../../fleet/references/sync.md)"), copy: pointer.includes("## Per PR"), short: pointer.trim().split("\n").length <= 3 };
  assert.deepEqual(shape, { links: true, copy: false, short: true }, "steward keeps a one-line pointer, not a second copy");
  assert.deepEqual(missing(read(".claude/skills/steward/SKILL.md"), ["(../fleet/references/sync.md)"]), []);
});

test("#9552 m1: `brief.mjs sync <n>` re-reads needs-sync on the live head and refuses what sync-pr would refuse", () => {
  const live = (verdict) => ({ head: "abcdef1234", branch: "claude/x", verdict });
  let [rc, out] = runSync(["sync", "9336"], live("conflict"));
  assert.equal(rc, 0, out);
  assert.equal(out.split("\n")[0], "SYNC #9336 — head abcdef1 · needs-sync conflict · branch claude/x");
  [rc, out] = runSync(["sync", "9336", "--head", "1111111", "--verdict", "stale-red"], live("conflict"));
  assert.equal(rc, 0, out);
  assert.deepEqual(missing(out, ["note: --verdict stale-red is stale; needs-sync now reads conflict", "SYNC #9336 — head abcdef1 · needs-sync conflict"]), [], "the live read wins over the caller's flags");
  for (const v of ["no", "tip-red"]) {
    [rc, out] = runSync(["sync", "9336", "--verdict", "conflict"], live(v));
    assert.equal(rc, 1, out);
    assert.equal(out, `= brief sync-refused #9336 — needs-sync reads \`${v}\` on abcdef1: sync-pr would refuse it; send nothing`);
  }
  [rc, out] = runSync(["sync", "9336"]);
  assert.equal(rc, 3, out);
  assert.deepEqual(missing(out, ["sync-refused #9336", "no live read"]), []);
  assert.equal(runSync(["sync", "x"])[0], 2);
  for (const v of [...SYNC_VERDICTS, "no", "tip-red"]) {
    const o = runSync(["sync", "9336"], live(v))[1] + (syncMessage({ number: 1, ...live(v) }).text || "");
    assert.deepEqual(["--onto-red-tip", "--force-clean-behind"].filter((f) => o.includes(f)), [], `${v}: never prints a force flag`);
  }
});

test("#9552 m1: liveSync reads the PR's head branch and asks needs-sync with fetch and the merge check, as sync-pr does", () => {
  let asked;
  const api = (p) => (p === "pulls/9336" ? { json: { head: { ref: "claude/x", sha: "f".repeat(40) } } } : { error: "404" });
  const r = liveSync(9336, { api, check: (b, o) => { asked = [b, o.fetch, typeof o.mergeCheck]; return { ok: true, verdict: "tip-red", head: "a".repeat(40) }; } });
  assert.deepEqual(asked, ["claude/x", true, "function"]);
  assert.deepEqual(r, { head: "a".repeat(40), branch: "claude/x", verdict: "tip-red" });
  assert.equal(liveSync(1, { api, check: () => assert.fail("no check without a PR") }).error, "cannot read PR #1: 404");
  assert.equal(liveSync(9336, { api, check: () => ({ ok: false, error: "fetch failed" }) }).error, "needs-sync could not decide: fetch failed");
});

// ── spec / launch from an issue ──
// `spec` / `launch` and lib/brief-from-issue.mjs: a launch spec derived from an issue body (Bryce,
// 2026-12-08 23:28Z: "shouldnt we be generated briefs automatically"). Fixture bodies are trimmed copies of #9565 (the
// planner shape: members, Files (OWNED), Skill, Collides) and #9568 (a hunt batch with a bare `Files:` line: refused).
// No network: the issue, the tip run, the Board and the open pulls are stand-ins.

// Paths built from prefixes so the docs-integrity path scan does not read a planned (not yet real) file as a reference.
const SH = "js/render/shared/", T = "tests/unit/";
const B9565 = [
  "**remaining:** m1, m2, m3, all unclaimed. Planned 2026-12-08 (TASK plan-8584-epics), tip `f1d469e6`.",
  "Source: #6547 steps 7, 9 and 10. Each PR writes `Refs #<this>`. Skill `renderer-debug` (TLX/GLX), `scenery-dress` (m2 kinds), `check-changes`.",
  "",
  "## Members",
  "",
  "- [ ] **m1 — step 7: TLX per-cell instance cull through `LodSelect.select`.** Replace the TLX `InstCells.collectVisible` call (`js/render/three/tlx.js:2462`). **Done when:** `tests/unit/lod-select.test.mjs` gains a TLX case; `lsp_diagnostics` clean.",
  `- [ ] **m2 — step 9: the first declared LOD kinds.** Trees declare px bands. Files: \`js/track/scenery/nature.js\`, a \`LodKinds\` table in \`${SH}\`. **Done when:** detail-0 hashes unchanged (\`${T}lod-census.test.mjs\`).`,
  "- [ ] **m3 — step 10: governor `lodReach` rung.** A rung in `js/perf/governor.js`. **Collides:** PR #9544 edits `js/perf/governor.js`: start after it merges. **Done when:** `tests/unit/perf-governor-upper.test.mjs` pins the shed order.",
  "",
  "## Merge order",
  "",
  `m1 → m2 → m3, one PR each. Files (OWNED): \`js/render/three/tlx.js\` (instanced cull block only), \`${SH}lod-select.js\`, \`js/perf/governor.js\`, \`docs/DEBUG-HOOKS.md\`, the tests named above. Collides: none today (\`tools/ci/path-overlap.mjs\`, on \`${SH}\`).`,
].join("\n");
const B9568 = [
  "Source: hunt `hunt-iphone-webgpu` staging issue #9561. Order: m1, m2, m3 (disjoint files). Skill: `renderer-debug`. Model: Sonnet.",
  "## Members",
  "- [ ] **m1: TLX lamp shadow map takes depth32float without `float32-filterable` (desktop).** `js/render/three/tlx-shadow.js:199-203`. **Done when:** a unit case asserts the type.",
  "## Merge order",
  "One PR, m1, m2, m3 as separate commits.",
  "Files: `js/render/three/tlx-shadow.js`, `js/render/three/tsl-lit.js`, plus their unit tests.",
].join("\n");
const ISSUE = (n, body, extra = {}) => ({ number: n, title: `batch: fixture ${n}`, body, state: "open", labels: [{ name: "ready" }, { name: "batch" }], ...extra });
const SKILLS = ["renderer-debug", "scenery-dress", "check-changes", "code-nav"];
const TIP = { state: "green", sha: "f1d469e6aaaa" };

test("the body parsers: members, OWNED line (cut before Collides), paths, skills, collides, merge order, Done-when", () => {
  assert.deepEqual(members(B9565).map((m) => m.id), ["m1", "m2", "m3"]);
  assert.equal(members(B9565)[0].title, "step 7: TLX per-cell instance cull through `LodSelect.select`");
  assert.ok(!ownedLine(B9565).includes("path-overlap"));
  assert.deepEqual(pathsIn(ownedLine(B9565)), ["js/render/three/tlx.js", `${SH}lod-select.js`, "js/perf/governor.js", "docs/DEBUG-HOOKS.md"]);
  assert.equal(asPath("js/render/three/tlx.js:2462"), "js/render/three/tlx.js");
  assert.equal(asPath("LodSelect.select"), null);
  assert.equal(asPath("G.flow = "), null);
  assert.equal(asPath("AGENTS.md"), "AGENTS.md");
  assert.deepEqual(skillsIn(B9565, SKILLS), ["renderer-debug", "scenery-dress", "check-changes"]);
  assert.deepEqual(skillsIn("Skill `renderer-debug`, `not-a-skill`.", SKILLS), ["renderer-debug"]);
  assert.equal(collides("Collides: none today (x)"), null);
  assert.equal(collides(members(B9565)[2].row), "PR #9544 edits `js/perf/governor.js`: start after it merges.");
  assert.equal(mergeOrder(B9565), "m1 → m2 → m3, one PR each.");
  assert.deepEqual(doneWhen(members(B9565)[0].row), ["`tests/unit/lod-select.test.mjs` gains a TLX case; `lsp_diagnostics` clean."]);
});

test("#9565 shape, member m1: task is the title + the row, OWNED is the body's line plus the row's tests, skills from the Skill line", () => {
  const r = specFromIssue(ISSUE(9565, B9565), { member: "m1", tip: TIP, skills: SKILLS, ask: "generate briefs", askAt: "2026-12-08 23:28Z" });
  assert.equal(r.error, undefined);
  const s = r.spec;
  assert.equal(s.kind, "ISSUE");
  assert.equal(s.number, 9565);
  assert.equal(s.task, "m1 of batch #9565 (batch: fixture 9565): step 7: TLX per-cell instance cull through `LodSelect.select`. Replace the TLX `InstCells.collectVisible` call (`js/render/three/tlx.js:2462`). **Done when:** `tests/unit/lod-select.test.mjs` gains a TLX case; `lsp_diagnostics` clean.");
  assert.deepEqual(s.owned, ["js/render/three/tlx.js", `${SH}lod-select.js`, "js/perf/governor.js", "docs/DEBUG-HOOKS.md", "tests/unit/lod-select.test.mjs"]);
  assert.deepEqual(s.skills, ["renderer-debug", "scenery-dress", "check-changes"]);
  assert.equal(s.stopAndTell, DEFAULT_STOP);
  assert.equal(s.scope, "one PR: member m1 of #9565 only; it writes `Refs #9565`, the batch's last member writes `Closes #9565` (Merge order: m1 → m2 → m3, one PR each.)");
  assert.deepEqual(s.tip, TIP);
  assert.equal(s.ask, "generate briefs");
  assert.equal(s.askAt, "2026-12-08 23:28Z");
  assert.equal(s.state, "labels ready,batch; remaining: m1, m2, m3, all unclaimed. Planned 2026-12-08 (TASK plan-8584-epics), tip `f1d469e6`.");
  assert.deepEqual(specProblems(s), [], "the derived spec passes render's own checks");
});

test("#9565 shape: m2's own Files: list wins over the OWNED line; m3's Collides becomes STOP AND TELL ME", () => {
  const m2 = specFromIssue(ISSUE(9565, B9565), { member: "m2", tip: TIP, skills: SKILLS });
  assert.deepEqual(m2.spec.owned, ["js/track/scenery/nature.js", SH, `${T}lod-census.test.mjs`]);
  assert.deepEqual(m2.notes, ["OWNED from m2's Files: list, not the body's OWNED line"]);
  const m3 = specFromIssue(ISSUE(9565, B9565), { member: "m3", tip: TIP, skills: SKILLS });
  assert.equal(m3.spec.stopAndTell, "PR #9544 edits `js/perf/governor.js`: start after it merges.");
  assert.deepEqual(m3.spec.owned, ["js/render/three/tlx.js", `${SH}lod-select.js`, "js/perf/governor.js", "docs/DEBUG-HOOKS.md", "tests/unit/perf-governor-upper.test.mjs"]);
});

test("whole issue (no member): task is the title + every Done-when row; no tip read marks the tip paused", () => {
  const r = specFromIssue(ISSUE(9565, B9565), { skills: SKILLS });
  assert.equal(r.spec.task, "batch: fixture 9565. Done when: `tests/unit/lod-select.test.mjs` gains a TLX case; `lsp_diagnostics` clean. | detail-0 hashes unchanged (`tests/unit/lod-census.test.mjs`). | `tests/unit/perf-governor-upper.test.mjs` pins the shed order. (members m1, m2, m3; the body's Merge order rules)");
  assert.equal(r.spec.stopAndTell, "PR #9544 edits `js/perf/governor.js`: start after it merges.");
  assert.equal(r.spec.tip.state, "paused");
  assert.equal(r.spec.scope, "per the body's Merge order: m1 → m2 → m3, one PR each.");
  assert.deepEqual(specProblems(r.spec), []);
});

test("#9568 shape (a bare `Files:` line, no OWNED): refused so the orchestrator writes the spec by hand", () => {
  const r = specFromIssue(ISSUE(9568, B9568), { member: "m1", tip: TIP, skills: SKILLS });
  assert.equal(r.code, 1);
  assert.equal(r.error, `#9568: ${NO_OWNED}`);
});

// #9585 shape (orchestrator field report, 2026-12-09 00:06Z): `**Files (OWNED):**` is a heading over a bullet list.
const CI = "tools/ci/", ST = ".claude/skills/steward/";
const B9585 = [
  "## Goal", "One call per land step.", "",
  "- [ ] **m1 — ship-pr writes the body.** One PATCH.", "  - **Done when:** a unit test in `tests/unit/` pins the PATCH body.", "",
  "**Files (OWNED):**", `- \`${CI}ship-pr.mjs\``, `- \`${CI}gh-body.mjs\` (export the op functions only)`, "- their unit tests",
  `- \`${ST}SKILL.md\``, `- \`${ST}references/land.md\``, "",
  "`tools/ci/` is CONFIG, so routine `config-ok` applies.", "",
  `**Collides:** #9581 on \`${ST}references/sync-worker.md\`. Rebase after it.`,
].join("\n");

test("#9585 shape: an OWNED heading over a bullet list reads every bullet path, and stops at the first non-bullet line", () => {
  assert.equal(ownedLine(B9585), `\`${CI}ship-pr.mjs\`; \`${CI}gh-body.mjs\` (export the op functions only); their unit tests; \`${ST}SKILL.md\`; \`${ST}references/land.md\``);
  const r = specFromIssue(ISSUE(9585, B9585), { tip: TIP, skills: SKILLS });
  assert.equal(r.error, undefined);
  assert.deepEqual(r.spec.owned, [`${CI}ship-pr.mjs`, `${CI}gh-body.mjs`, `${ST}SKILL.md`, `${ST}references/land.md`, T]);
  assert.equal(ownedLine("**Files (OWNED):**\n\nprose, no bullets"), "");
  assert.equal(specFromIssue(ISSUE(1, "**Files (OWNED):**\n\nprose")).code, 1);
});

// #9576 shape (field row 5): OWNED prose points at sites "named above"; the paths cited before it fold in, with a note.
const B9576 = [
  "## Goal", "Arm and skip sites call Dom helpers.", "",
  `- arm sites: \`${SH}a.js:12\`, \`${SH}b.js:40-44\``, `- skip sites: \`${SH}c.js:7\``, "",
  `Files (OWNED): the arm sites and the skip sites named above (those blocks only), \`${SH}dom.js\``,
].join("\n");

test("#9576 shape: OWNED prose that says \"named above\" folds in the paths cited before it and notes OWNED-INCOMPLETE", () => {
  const r = specFromIssue(ISSUE(9576, B9576), { tip: TIP, skills: SKILLS });
  assert.deepEqual(r.spec.owned, [`${SH}dom.js`, `${SH}a.js`, `${SH}b.js`, `${SH}c.js`]);
  assert.deepEqual(r.notes, ['OWNED-INCOMPLETE: the OWNED line points at paths "above"; folded 3 cited path(s) in: check them and narrow to the blocks it names']);
});

test("field row 4: a roster or hub file in OWNED never widens a carve to every test that names it", () => {
  const tests = [{ file: `${T}x.test.mjs`, text: "tools/manifest.cjs" }, { file: `${T}y.test.mjs`, text: "js/core/lazy-bundles.js" }];
  assert.deepEqual(carveTests(["tools/manifest.cjs", "js/core/lazy-bundles.js"], tests), [`${T}y.test.mjs`]);
});

test("refusals: an unknown member, a PR, a closed issue; a held label is a note, not a refusal", () => {
  assert.equal(specFromIssue(ISSUE(9565, B9565), { member: "m9" }).error, "#9565 has no member m9 (members: m1, m2, m3)");
  assert.equal(specFromIssue(ISSUE(9565, B9565, { pull_request: {} })).error, "#9565 is a pull request: launch it as CONTINUE PR");
  assert.equal(specFromIssue(ISSUE(9565, B9565, { state: "closed" })).error, "#9565 is closed");
  const held = specFromIssue(ISSUE(9565, B9565, { labels: [{ name: "claimed" }] }), { member: "m1", tip: TIP });
  assert.deepEqual(held.notes, ["#9565 carries claimed: check the launch rule (`brief.mjs dup --issue 9565`, its claim comments) before launching"]);
});

const deps = (issue, out) => ({
  log: (l) => out.push(l),
  api: (p) => (p === `issues/${issue.number}` ? { json: issue } : { error: `unexpected ${p}` }),
  readDoneTip: () => ({ status: "completed", conclusion: "success", head_sha: TIP.sha, id: 1 }),
  readTip: () => null, readHold: () => null, listOpen: () => ({ json: [] }), now: () => Date.parse("2026-12-08T23:40:00Z"),
});

test("main spec: prints the JSON (askAt now is stamped), --out writes it; a #9568 body exits 1", () => {
  const out = [];
  assert.equal(main(["spec", "--issue", "9565", "--batch-member", "m1", "--ask", "generate briefs"], deps(ISSUE(9565, B9565), out)), 0);
  const spec = JSON.parse(out.filter((l) => !l.startsWith("note:")).join("\n"));
  assert.equal(spec.askAt, "2026-12-08 23:40Z");
  assert.deepEqual(spec.tip, { state: "green", sha: TIP.sha });
  const written = {}, o2 = [];
  assert.equal(main(["spec", "--issue", "9565", "--out", "scratch/s.json"], { ...deps(ISSUE(9565, B9565), o2), write: (f, t) => { written[f] = t; } }), 0);
  assert.equal(JSON.parse(written["scratch/s.json"]).number, 9565);
  const o3 = [];
  assert.equal(main(["spec", "--issue", "9568"], deps(ISSUE(9568, B9568), o3)), 1);
  assert.equal(o3.at(-1), `= brief spec-refused — #9568: ${NO_OWNED}`);
  assert.equal(main(["spec", "--issue", "x"], deps(ISSUE(9565, B9565), [])), 2);
});

test("main launch: the brief, then CREATE_SESSION args whose prompt is the sent text; admit 0 refuses", () => {
  const out = [];
  assert.equal(main(["launch", "--issue", "9565", "--batch-member", "m1", "--admit", "1", "--no-dup"], deps(ISSUE(9565, B9565), out)), 0);
  const text = out.join("\n");
  const cs = JSON.parse(out.find((l) => l.startsWith("CREATE_SESSION: ")).slice(16));
  assert.equal(cs.title, launchTitle(9565, "batch: fixture 9565", "m1"));
  assert.equal(cs.title, "ISSUE 9565 m1: batch: fixture 9565");
  assert.deepEqual(cs.tags, ["apex:issue-9565"]);
  assert.equal(cs.permission_mode, "auto");
  assert.deepEqual(cs.extra_allowed_tools, ["mcp__claude-code-remote__send_message"]);
  assert.equal(splitLaunch(text.slice(text.indexOf(BRIEF_HEADER), text.indexOf("\nCREATE_SESSION: "))).brief.trimEnd(), cs.prompt, "the prompt is exactly the text above the LAUNCH: block");
  assert.deepEqual(lintBrief(splitLaunch(cs.prompt).brief), []);
  assert.equal(cs.prompt.split("\n").find((l) => l.startsWith("SKILLS:")), "SKILLS: load skill `renderer-debug`, then skill `scenery-dress`, then skill `check-changes`, before the first edit");
  const o2 = [];
  assert.equal(main(["launch", "--issue", "9565", "--batch-member", "m1", "--admit", "0", "--no-dup"], deps(ISSUE(9565, B9565), o2)), 2);
  assert.ok(!o2.some((l) => l.startsWith("CREATE_SESSION")));
  assert.equal(main(["launch", "--issue", "9565", "--attended"], deps(ISSUE(9565, B9565), [])), 2);
});

// #9591 m1

const WSPEC = {
  kind: "ISSUE", number: 6400, role: "worker", ask: "fix", askAt: "2026-11-25 02:47Z", task: "t", scope: "ONE PR",
  owned: ["tools/ci/tip-alarm.mjs"], forbidden: ["tools/ci/merge-gate.mjs"], stopAt: "start+150k", model: "inherited",
  tip: { state: "paused", sha: "c1e4f9590000", note: "wait" },
};
const WNOW = Date.parse("2026-12-09T04:00:00Z");

test("render --prompt-out writes the send text without the LAUNCH: block", () => {
  const files = {}, out = [];
  const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold", "--prompt-out", "p.txt"],
    { log: (l) => out.push(l), read: () => JSON.stringify(WSPEC), write: (f, t) => { files[f] = t; }, now: () => WNOW });
  assert.equal(rc, 0, out.join("\n"));
  assert.equal(files["p.txt"].search(/^LAUNCH:/m), -1);
  assert.equal(out.filter((l) => l.startsWith("= brief prompt-out")).length, 1);
  assert.equal(out.filter((l) => l.startsWith("LAUNCH:")).length, 1, "the metadata block still prints");
});

test("render --prompt-out writes nothing when render refuses", () => {
  const files = {};
  const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold", "--prompt-out", "p.txt"],
    { log: () => {}, read: () => JSON.stringify({ ...WSPEC, stopAt: undefined }), write: (f, t) => { files[f] = t; }, now: () => WNOW });
  assert.notEqual(rc, 0);
  assert.deepEqual(files, {});
});

const WPR = { number: 9600, state: "open", draft: false, mergeable_state: "clean", labels: [{ name: "land" }, { name: "lane:claude" }], title: "x",
  head: { sha: "0123456789abcdef0123456789abcdef01234567", ref: "b" } };

test("watchLine is the one WATCH #<pr> <head7> line", () => {
  assert.equal(watchLine(WPR), "WATCH #9600 0123456 ready mergeable=clean labels=land,lane:claude");
  assert.equal(watchLine({ ...WPR, draft: true, labels: [] }), "WATCH #9600 0123456 draft mergeable=clean labels=-");
});

// #15059 row 2 + handover (comment 8075067291): fetchSentinel is scoped to the caller's account.
test("#15059 handover takes this account's ```sentinel block, not the other account's newer one", () => {
  const fence = (session, account, at, watch) => `\`\`\`sentinel\nsession: ${session}\n${account ? `account: ${account}\n` : ""}at: ${at}\nwatch: ${watch}\n\`\`\``;
  const comments = [
    { user: { login: "brycejmurrin" }, body: fence("session_Mine", "fullaccess-h", "2026-12-25T10:00Z", "#11@aaaaaaaa") },
    { user: { login: "brycejmurrin" }, body: fence("session_Theirs", "w-i", "2026-12-25T11:00Z", "#22@bbbbbbbb") },
  ];
  const api = (p) => (p === "issues/1780" ? { json: { comments: 2 } } : { json: comments });
  const writes = {}, out = [];
  const code = main(["handover", "--account", "fullaccess-h"], { api, log: (x) => out.push(x), write: (f, t) => { writes[f] = t; }, env: {} });
  assert.equal(code, 0, out.join("\n"));
  assert.equal(writes["scratch/sentinel/handover.txt"], "#11 aaaaaaaa\n");
  assert.equal(out[0].includes("session_Mine"), true);
  const viaEnv = {}, envOut = [];
  assert.equal(main(["handover"], { api, log: (x) => envOut.push(x), write: (f, t) => { viaEnv[f] = t; }, env: { APEX_ACCOUNT: "fullaccess-h" } }), 0);
  assert.equal(viaEnv["scratch/sentinel/handover.txt"], "#11 aaaaaaaa\n");
  const legacy = [
    { user: { login: "brycejmurrin" }, body: fence("session_Mine", "fullaccess-h", "2026-12-25T10:00Z", "#11@aaaaaaaa") },
    { user: { login: "brycejmurrin" }, body: fence("session_Legacy", "", "2026-12-25T12:00Z", "#33@cccccccc") },
    { user: { login: "brycejmurrin" }, body: fence("session_Theirs", "w-i", "2026-12-25T13:00Z", "#22@bbbbbbbb") },
  ];
  const apiL = (p) => (p === "issues/1780" ? { json: { comments: 3 } } : { json: legacy });
  const leg = {};
  assert.equal(main(["handover", "--account", "fullaccess-h"], { api: apiL, log: () => {}, write: (f, t) => { leg[f] = t; }, env: {} }), 0);
  assert.equal(leg["scratch/sentinel/handover.txt"], "#33 cccccccc\n", "a block with no account: still counts");
});

test("watch <pr> reads one pull; an unreadable PR is exit 3", () => {
  const out = [], seen = [];
  const api = (p) => { seen.push(p); return { json: WPR }; };
  assert.equal(main(["watch", "#9600"], { log: (l) => out.push(l), api }), 0);
  assert.deepEqual(seen, ["pulls/9600"]);
  assert.deepEqual(out, ["WATCH #9600 0123456 ready mergeable=clean labels=land,lane:claude"]);
  const bad = [];
  assert.equal(main(["watch", "9600"], { log: (l) => bad.push(l), api: () => ({ error: "HTTP 404" }) }), 3);
  assert.equal(bad[0].split(" ")[3], "cannot-judge");
  assert.equal(main(["watch", "x"], { log: () => {}, api }), 3);
});

// #10211 A6/B1/B2: the sentinel and reviewer launch specs live as JSON under ## Launch on their role page, skill fleet
// references/sentinel.md and references/shepherd.md (design B, 2026-12-12); both render and lint clean. The reviewer gets its own protocol line (it ships, so it is no survey; it owns no PR, so no SHIP: line) and
// keeps the inherited model; the sentinel launches on sonnet.
const launchSpec = (page) => {
  const file = `fleet/references/${page}.md`;
  const text = fs.readFileSync(path.join(ROOT, ".claude/skills", file), "utf8");
  const m = /^## Launch\n[\s\S]*?```json\n([\s\S]*?)\n```/m.exec(text);
  assert.ok(m, `${file}: a \`\`\`json spec under ## Launch`);
  return JSON.parse(m[1]);
};

test("#10211: the fleet sentinel and shepherd §Launch specs render and lint clean", () => {
  const now = Date.parse("2026-12-10T09:00:00Z");
  for (const [file, tag, model] of [["sentinel", "apex:task-pr-sentinel", "sonnet (create_session model)"], ["shepherd", "apex:task-pr-shepherd", "inherited (omit create_session model)"]]) {
    const spec = launchSpec(file);
    assert.deepEqual(specProblems(spec, loadRoles(), { now }), [], file);
    const { brief, launch } = splitLaunch(renderBrief(spec));
    assert.deepEqual(lintBrief(brief, { now }), [], file);
    assert.equal(sessionTag(spec.kind, spec.slug), tag, file);
    assert.equal(lineOf(launch, "  model:"), `  model: ${model}`, file);
    assert.equal(lineOf(brief, "STOP AT:"), `STOP AT: ${fitStopAt(spec).stopAt}`, file);
  }
});

// #12757 + R10 C2 (#13426): the PR sentinel ROTATES at an absolute cap under autocompact (SENTINEL_STOP_MIN_K–MAX_K,
// read from fleet-roles.json context since D-#13836; a relative
// start+120k cap fired 3 min into a launch), and its reconcile reads sentinel-reconcile's act lines, never the board JSON.
test("#12757: the sentinel brief carries an absolute STOP AT above autocompact and a lean reconcile; a relative cap is refused", () => {
  const spec = launchSpec("sentinel"), now = Date.parse("2026-12-16T23:30:00Z");
  const { brief } = splitLaunch(renderBrief(spec));
  const ctx = contextCaps();
  assert.equal(sentinelStopProblem({ role: "pr-sentinel", stopAt: lineOf(brief, "STOP AT:").slice("STOP AT: ".length) }), null, "the shipped spec's absolute cap is in bounds");
  assert.ok(Number.parseInt(SENTINEL_STOP_AT, 10) >= SENTINEL_STOP_MIN_K && Number.parseInt(SENTINEL_STOP_AT, 10) <= SENTINEL_STOP_MAX_K, "R10 C2: absolute, under autocompact minus the margin");
  assert.equal(SENTINEL_STOP_AT, ctx.caps.sentinel, "D-#13836: brief.mjs reads the sentinel cap from fleet-roles.json");
  assert.equal(SENTINEL_STOP_MAX_K, ctx.autocompactK - ctx.marginK, "D-#13836: the ceiling moves with the window");
  assert.equal(SENTINEL_STOP_MIN_K, ctx.firstTurnK.sentinel + 30, "D-#13836: a first reconcile's room above the first turn");
  assert.match(sentinelStopProblem({ role: "pr-sentinel", stopAt: "270k" }), /rotates at an absolute cap/, "the old compact-in-place 270k is refused");
  assert.match(sentinelStopProblem({ role: "pr-sentinel", stopAt: "start+40k" }), /absolute/);
  assert.deepEqual(specProblems(spec, loadRoles(), { now }), [], "the shipped spec passes both sentinel checks");
  const piped = { ...spec, scope: "every SUBSCRIBE row of the board reconcile (pr-board --json --sessions | sentinel-reconcile --board)" };
  assert.ok(specProblems(piped, loadRoles(), { now }).some((p) => /never the pr-board JSON whole/.test(p)), "a scope piping the full board JSON is refused");
  for (const stopAt of ["start+120k", "start+200k", `${SENTINEL_STOP_MAX_K + 1}k`, "100k"]) {
    assert.ok(specProblems({ ...spec, stopAt }, loadRoles(), { now }).some((p) => /rotates at an absolute cap/.test(p)), stopAt);
  }
  assert.equal(sentinelStopProblem({ role: "hunter", stopAt: "start+150k" }), null, "a worker's relative cap stands");
  assert.equal(sentinelStopProblem({ role: "pr-shepherd", stopAt: "start+160k" }), null, "the shepherd keeps its own cap");
});

test("#10211 B2: the shepherd role gets SHEPHERD_LINE, no SHIP: line, no count-first step; the sentinel stays a survey with SENTINEL_LINE", () => {
  const shepherd = launchSpec("shepherd"), sentinel = launchSpec("sentinel");
  assert.equal(isShepherd(shepherd), true);
  assert.equal(isSurvey(shepherd), false, "it ships, so it is no survey");
  const lines = renderBrief(shepherd).split("\n");
  assert.equal(lines[1], `TASK pr-shepherd for the orchestrator (${ORCH_ADDRESS}). ${SHEPHERD_LINE}`);
  assert.deepEqual(lines.filter((l) => l === SHIP_LINE), [], "it owns no PR of its own");
  assert.equal(lines.some((l) => l.startsWith("FIRST STEP:")), false, "its subagents count");
  assert.equal(isShepherd({ role: "pr-shepherd" }), true);
  // back-compat for one rotation; drop after 2026-12-26
  assert.equal(isShepherd({ role: "pr-review-ship" }), true, "the 2026-12-10 Judge's role");
  for (const role of ["pr-reviewer", "reviewer", "hunter", "pr-sentinel"]) assert.equal(isShepherd({ role }), false, `${role}: a one-off review brief stays count-first`);
  assert.equal(isSurvey(sentinel), true);
  assert.ok(renderBrief(sentinel).split("\n")[1].endsWith(SENTINEL_LINE));
});

test("design B (2026-12-12): the sentinel and shepherd briefs load skill fleet, then their role page; every page exists", () => {
  assert.equal(SENTINEL_LINE, "Load skill `fleet` (Skill tool) first, then read its references/sentinel.md and follow it; they and AGENTS.md bind; this brief adds only per-launch facts.");
  assert.equal(SHEPHERD_LINE, "Load skill `fleet` (Skill tool) first, then read its references/shepherd.md and follow it (skill `steward` references/lease.md for an adoption); they and AGENTS.md bind; this brief adds only per-launch facts.");
  assert.equal(fleetLoadLine("sentinel"), SENTINEL_LINE);
  assert.equal(fleetRef("shepherd"), "skill fleet references/shepherd.md");
  assert.equal(fleetRef("worker"), null);
  assert.equal(fleetRef("toString"), null);
  assert.deepEqual(Object.keys(FLEET_PAGES), ["sentinel", "shepherd", "sync", "planner", "hunter", "groomer", "retro"]);
  for (const page of Object.values(FLEET_PAGES)) assert.equal(fs.existsSync(path.join(ROOT, ".claude/skills/fleet/references", `${page}.md`)), true, page);
  for (const page of ["sentinel", "shepherd"]) {
    const spec = launchSpec(page);
    assert.equal(/skill `pr-/.test(spec.task), false, `${page}: the spec task names no retired skill`);
    assert.equal(renderBrief(spec).includes("skill `pr-"), false, `${page}: the brief names no retired skill`);
  }
});

test("fleet §Session names: render titles the standing roles `PR sentinel|shepherd <account> · <k>`; a worker gets none", () => {
  const shepherd = launchSpec("shepherd"), sentinel = launchSpec("sentinel");
  assert.equal(roleTitle(shepherd, "fullaccess-h"), "PR shepherd fullaccess-h · 1");
  assert.equal(roleTitle({ ...shepherd, slug: "pr-shepherd-3" }, "fullaccess-h"), "PR shepherd fullaccess-h · 3");
  assert.equal(roleTitle({ ...sentinel, slug: "pr-sentinel-2" }, "wi"), "PR sentinel wi · 2");
  assert.equal(roleTitle(sentinel, ""), "PR sentinel <account> · 1");
  assert.equal(roleTitle({ kind: "ISSUE", number: 5, role: "worker" }, "wi"), null);
  const { launch } = splitLaunch(renderBrief({ ...shepherd, slug: "pr-shepherd-2", account: "fullaccess-h" }));
  assert.equal(lineOf(launch, "  title:"), "  title: PR shepherd fullaccess-h · 2");
});

test("#10479 m1: the read-only sentinel brief has no WRITES probe, no ESCALATE and no count-first step; a sonnet hunter keeps all three", () => {
  const sentinel = launchSpec("sentinel");
  assert.equal(isSentinel(sentinel), true);
  const { brief } = splitLaunch(renderBrief(sentinel));
  const lines = brief.split("\n");
  assert.deepEqual(lines.filter((l) => l === WRITE_PROBE_LINE), [], "it makes no GitHub write");
  assert.deepEqual(lines.filter((l) => l.startsWith("ESCALATE:")), [], "it pushes nothing, so a red is never its to hand back");
  assert.deepEqual(lines.filter((l) => l.startsWith("FIRST STEP:")), [], "it routes, it reads no code");
  const hunter = { ...sentinel, slug: "hunt-x", role: "hunter", model: "sonnet", modelWhy: "a cheap slice", tags: undefined };
  assert.equal(isSentinel(hunter), false);
  const other = splitLaunch(renderBrief(hunter)).brief.split("\n");
  assert.equal(other.filter((l) => l === WRITE_PROBE_LINE).length, 1, "every other brief keeps the probe");
  assert.ok(other.some((l) => l.startsWith("ESCALATE:")), "below Opus keeps ESCALATE");
  assert.ok(other.some((l) => l.startsWith("FIRST STEP:")), "a hunter stays count-first");
});

test("#10211 A1: `send sentinel` resolves the newest block's sentinel: line; none is code no-sentinel naming the fallback", () => {
  const withSentinel = block("session_new222", "2026-12-10T08:00:00Z").replace("at: ", "sentinel: session_sent2222 (Sentinel 2)\nshepherd: session_judge333\nat: ");
  const { blocks } = parseOrchestratorBlocks([block("session_old111", "2026-12-10T07:00:00Z").replace("at: ", "sentinel: session_sent1111\nat: "), withSentinel]);
  assert.deepEqual([newestBlock(blocks).sentinel, newestBlock(blocks).shepherd], ["session_sent2222", "session_judge333"]);
  const sh = resolveRecipient("shepherd", blocks);
  assert.equal(sh.session, "session_judge333");
  assert.equal(sh.why, "the live PR shepherd (block at 2026-12-10T08:00:00Z)");
  // back-compat for one rotation: the old `reviewer:` line reads as `shepherd:`; drop after 2026-12-26
  const old = parseOrchestratorBlocks([block("session_new222", "2026-12-10T08:00:00Z").replace("at: ", "reviewer: session_judge444\nat: ")]).blocks;
  assert.equal(newestBlock(old).shepherd, "session_judge444");
  assert.equal(resolveRecipient("shepherd", parseOrchestratorBlocks([block("session_new222", "2026-12-10T08:00:00Z")]).blocks).code, "no-shepherd");
  const r = resolveRecipient("sentinel", blocks);
  assert.equal(r.session, "session_sent2222");
  assert.equal(r.why, "the live PR sentinel (block at 2026-12-10T08:00:00Z)");
  const none = resolveRecipient("sentinel", parseOrchestratorBlocks([block("session_new222", "2026-12-10T08:00:00Z")]).blocks);
  assert.equal(none.code, "no-sentinel");
  assert.equal(none.error, "the newest ```orchestrator block on #1780 names no `sentinel:`: no PR sentinel is live, so keep (or re-take) subscribe_pr_activity on your PR and stay until its ready run concludes (a red is yours, skill `steward` §Red; green → unsubscribe and end)");
  assert.equal(resolveRecipient("sentinel", []).code, "no-sentinel");
});

// #10551 (fleet transcript review #10543): every launch names its model; spec proposes sonnet for docs-only OWNED;
// lint refuses an orchestrator session id on any line that addresses the orchestrator. Fixture paths from a prefix
// (the docs-integrity path scan).
const DD = "docs/";
test("#10551: render refuses a spec that names no model (no MODEL: line); an explicit inherited prints one", () => {
  const { model, ...bare } = WSPEC, out = [];
  const files = {};
  const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold", "--prompt-out", "p.txt"],
    { log: (l) => out.push(l), read: () => JSON.stringify(bare), write: (f, t) => { files[f] = t; }, now: () => WNOW });
  assert.equal(rc, 1);
  assert.deepEqual(out, [NO_MODEL]);
  assert.deepEqual(files, {}, "a refused render writes no prompt");
  assert.equal(modelLine(bare, roleEnv("worker", loadRoles())), null, "no model named: no MODEL line");
  const brief = splitLaunch(renderBrief(WSPEC)).brief;
  assert.equal(brief.split("\n").find((l) => l.startsWith("MODEL:")), `MODEL: inherited — ${INHERITED_WHY}`);
  const sync = renderBrief({ kind: "SYNC", number: 9600, role: "sync", task: "t", scope: "s", owned: [], readOnly: true, stopAt: "start+150k", tip: { state: "green" } });
  assert.equal(sync.split("\n").find((l) => l.startsWith("MODEL:")), "MODEL: sonnet — the sync role's model (tests/data/fleet-roles.json)", "a role row's model counts as named");
});

test("#10551: spec proposes sonnet when every OWNED path is under docs/ or ends in .md, else inherited", () => {
  assert.deepEqual(["docs/a.txt", ".claude/skills/x/SKILL.md", "README.MD", "./docs/b"].map(isDocsPath), [true, true, true, true]);
  assert.deepEqual(["tools/ci/brief.mjs", "docsy/a.js", `${T}md.test.mjs`].map(isDocsPath), [false, false, false]);
  const docs = proposeModel({ owned: [`${DD}notes/X.md`, ".claude/skills/dispatcher/SKILL.md"] });
  assert.deepEqual([docs.model, docs.modelWhy], ["sonnet", DOCS_MODEL_WHY]);
  assert.deepEqual(specProblems({ ...WSPEC, model: undefined, ...docs, new: [`${DD}notes/X.md`] }, loadRoles(), { now: WNOW }), [], "the proposal passes the modelWhy rule");
  assert.equal(proposeModel({ owned: [`${DD}a.md`, "tools/ci/brief.mjs"] }).model, "inherited", "one code path keeps inherited");
  assert.equal(proposeModel({ owned: [], readOnly: true }).model, "inherited");
  assert.equal(proposeModel({ owned: [`${DD}a.md`], model: "opus" }).model, "opus", "a named model stands");
  const body = ["Docs fix.", "", "**Done when:** the note reads right.", "", `Files (OWNED): \`${DD}notes/X.md\`, \`.claude/skills/dispatcher/SKILL.md\``].join("\n");
  const out = [];
  assert.equal(main(["spec", "--issue", "9700"], deps(ISSUE(9700, body), out)), 0, out.join("\n"));
  const spec = JSON.parse(out.filter((l) => !l.startsWith("note:")).join("\n"));
  assert.deepEqual([spec.model, spec.modelWhy], ["sonnet", DOCS_MODEL_WHY]);
  const o2 = [];
  assert.equal(main(["spec", "--issue", "9565", "--batch-member", "m1"], deps(ISSUE(9565, B9565), o2)), 0);
  assert.equal(JSON.parse(o2.filter((l) => !l.startsWith("note:")).join("\n")).model, "inherited");
});

test("#10551: lint refuses a literal orchestrator session on a line a patch added; a worker id in STATE stays data", () => {
  const b = splitLaunch(renderBrief(SPEC)).brief;
  assert.deepEqual(lintBrief(b), []);
  const id = "session_01BEw9UJ1vTaMfSrzScQxiGj";
  const msg = `no literal orchestrator session (${id}): write "${ORCH_ADDRESS}"; the orchestrator rotates (#8019)`;
  assert.deepEqual(lintBrief(`${b}\nFirst: report to the orchestrator (${id}) before any edit.`), [msg]);
  assert.deepEqual(lintBrief(`${b}\n#10552 also edits brief.mjs; handing off: send_message ${id}`), [msg]);
  assert.deepEqual(lintBrief(b.replace(`for the orchestrator (${ORCH_ADDRESS})`, `for the orchestrator (session ${id})`).replace(`(send_message to ${ORCH_ADDRESS})`, `(send_message to session ${id})`)), [msg], "one finding per id");
  assert.deepEqual(lintBrief(`${b}\n#10552 (worker session_01WorkerAbcdef live) also edits brief.mjs`), [], "a worker id on a plain line is data");
  assert.deepEqual(orchSessionLiterals(`x\nSTATE: owner ${id}\nASK: y`), []);
});

// ── #10552: the rendered brief is final (no sed after render) ──
test("render --grant/--grant-at writes the ASK line; --stop, --stop-at and --report set theirs; the output passes lint", () => {
  const run = (spec, argv) => { const out = []; const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold", ...argv], { log: (l) => out.push(l), read: () => JSON.stringify(spec), now: () => NOW }); return [rc, out.join("\n")]; };
  const noAsk = { ...SPEC, ask: undefined, askAt: undefined };
  const [rc, text] = run(noAsk, ["--grant", "launch workers on everything ready", "--grant-at", "now", "--stop", "a ratchet blocks you: send the numbers", "--stop-at", "start+120k", "--report", "blocked | land added (PR open; GitHub merges)", "--account", "w-i"]);
  assert.equal(rc, 0, text);
  assert.equal(lineOf(text, "ASK"), `ASK (Bryce's grant, 2026-12-03 12:00Z): "launch workers on everything ready"`);
  assert.equal(lineOf(text, "STOP AND TELL ME:"), "STOP AND TELL ME: a ratchet blocks you: send the numbers");
  assert.equal(lineOf(text, "STOP AT:"), `STOP AT: ${WORKER_STOP()}`, "#13310: --stop-at start+120k (~225k) is fitted under autocompact");
  assert.equal(lineOf(text, "MESSAGE ME ONLY WHEN:"), `MESSAGE ME ONLY WHEN: blocked, land added (PR open; GitHub merges) (send_message to ${messageTarget("w-i")}; ${NO_PARENT})`, "--account names the launching account (#11418 m2)");
  assert.equal(splitLaunch(text).brief.match(/\bsession_[A-Za-z0-9]{6,}/), null, "the sent text names no literal session: the MESSAGE line needs no hand patch");
  assert.deepEqual(lintBrief(splitLaunch(text).brief, { now: NOW }), [], "render's output is final: it passes lint as is");
  assert.equal(run(noAsk, ["--grant", "x", "--grant-at", "2026-12-01 09:00Z"])[1].split("\n").find((l) => l.startsWith("ASK")), `ASK (Bryce's grant, 2026-12-01 09:00Z): "x"`, "a given time prints as given");
});

test("render --grant refusals: words and time go together, one ASK line, no future time, a flag needs a value", () => {
  const run = (spec, argv) => { const out = []; const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold", ...argv], { log: (l) => out.push(l), read: () => JSON.stringify(spec), now: () => NOW }); return [rc, out.join("\n")]; };
  const noAsk = { ...SPEC, ask: undefined, askAt: undefined };
  assert.equal(run(noAsk, ["--grant", "x"])[0], 2, "--grant without --grant-at is a usage error");
  assert.equal(run(noAsk, ["--grant-at", "now"])[0], 2, "--grant-at without --grant");
  assert.equal(run(noAsk, ["--stop-at"])[0], 2, "a flag at the end has no value");
  assert.equal(run(noAsk, ["--stop", "--report", "x"])[0], 2, "a flag never reads the next flag as its value");
  const [both, bothOut] = run(SPEC, ["--grant", "x", "--grant-at", "now"]);
  assert.equal(both, 1);
  assert.equal(lineOf(bothOut, "spec: one ASK"), "spec: one ASK line: a spec carries ask (Bryce's words for this task) or grant (the standing grant it launches under), not both");
  const [future, futureOut] = run(noAsk, ["--grant", "x", "--grant-at", "2026-12-04 12:00Z"]);
  assert.equal(future, 1);
  assert.equal(lineOf(futureOut, "spec: grant.at"), `spec: grant.at is in the future: stamp it with date -u (got "2026-12-04 12:00Z"; or askAt: "now")`);
  assert.deepEqual(withRenderFlags(SPEC, []), { spec: SPEC }, "no flag: the spec as is");
});

test("render lints its own output: a brief that would fail lint is refused, not printed", () => {
  const out = [];
  const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold", "--report", "ping session_017YzwxwuLgCPdFKWcWqqGc5"], { log: (l) => out.push(l), read: () => JSON.stringify(SPEC), now: () => NOW });
  assert.equal(rc, 1);
  assert.ok(!out.some((l) => l.startsWith("MESSAGE ME ONLY WHEN:")), "nothing to send is printed");
  assert.deepEqual(out.filter((l) => /^(lint|= brief)/.test(l)), [`lint: no literal orchestrator session (session_017YzwxwuLgCPdFKWcWqqGc5): write "${MESSAGE_TARGET}"; the orchestrator rotates (#8019)`, "= brief lint-refused — the rendered brief misses 1 line(s)"]);
});

test("gh-post --new-issue with `ready` runs brief.mjs spec's refusal check: no Files (OWNED): line, no issue", () => {
  const calls = [], out = [];
  const post = (body, labels) => main_post(["--new-issue", "--title", "t", "--body-file", "b.md", ...labels.flatMap((l) => ["--label", l])], { api: (...a) => { calls.push(a); return { json: { number: 9 } }; }, readFile: () => body, log: (l) => out.push(l), root: "/" });
  assert.equal(post("## Symptom\nno fence here\n", ["batch", "ready"]), 1);
  assert.equal(calls.length, 0, "nothing is created");
  assert.equal(out.at(-1), `gh-post ${readyBodyRefusal("t", "## Symptom\nno fence here\n")}`);
  assert.equal(readyBodyRefusal("t", "x"), "refused: a `ready` issue must pass brief.mjs spec, which reads: no `Files (OWNED):` (or `OWNED:`) line in the issue body: the planner shape is missing; write the spec by hand (brief.mjs render --spec). Add a `Files (OWNED):` line naming each backticked path, or file it without `ready`.");
  assert.equal(post("Files (OWNED): prose with no path\n", ["ready"]), 1, "an OWNED line naming no backticked path is refused too");
  assert.equal(post("## Symptom\nno fence here\n", ["bug"]), 0, "without `ready` the check does not run (a `batch` label reads the open count first, #15015 m1)");
  calls.length = 0;
  assert.equal(post("Files (OWNED): `tools/ci/brief.mjs`\n", ["ready"]), 0);
  assert.equal(calls.length, 2, "created, then labelled in one POST");
  assert.equal(readyBodyRefusal("t", "Files (OWNED): `tools/ci/brief.mjs`"), null);
});

test("ownedLine prefers a line that starts with the label over an earlier prose mention (#10552)", () => {
  const body = "## Symptom\n\n4 issues reached launch without a `Files (OWNED):` line and were re-groomed by hand.\n\n**Done when:** refuses a body with no `Files (OWNED):` line.\n\nFiles (OWNED): `tools/ci/brief.mjs`, `tests/unit/brief.test.mjs`, `tools/ci/gh-post.mjs`\n";
  assert.equal(ownedLine(body), "`tools/ci/brief.mjs`, `tests/unit/brief.test.mjs`, `tools/ci/gh-post.mjs`");
  const r = specFromIssue({ number: 7, title: "t", body, state: "open" });
  assert.deepEqual(r.spec.owned, ["tools/ci/brief.mjs", "tests/unit/brief.test.mjs", "tools/ci/gh-post.mjs"]);
  assert.equal(ownedLine("- **Files (OWNED):** `a/b.mjs`"), "`a/b.mjs`", "a bullet and bold label still lead the line");
  assert.equal(ownedLine("**Files (OWNED):**\n- `a/b.mjs`\n- `c/d.mjs`\n"), "`a/b.mjs`; `c/d.mjs`", "a heading over bullets");
  assert.equal(ownedLine("Scope note. Files (OWNED): `a/b.mjs`"), "`a/b.mjs`", "with no leading label, a mid-line one still counts");
});

test("ownedLine stops at the first sentence end: prose after the list adds no bare dirs (#10984, from #10974)", () => {
  const line = "Files (OWNED): `tools/agent/build-f1-dev-tools.mjs`, `tools/agent/output.mjs`, `tools/mcp/mcp-stdio-host.mjs`, `tests/unit/f1-dev-tools-codex.test.mjs`, `tests/unit/agent-output.test.mjs`, `tests/unit/mcp-stdio-host.test.mjs`. No `tests/` or `tools/` file reads `rpcResult` or `HOOK_TRIGGER` (grep above).";
  assert.deepEqual(pathsIn(ownedLine(`## Plan\n\n${line}\n`)), [
    "tools/agent/build-f1-dev-tools.mjs", "tools/agent/output.mjs", "tools/mcp/mcp-stdio-host.mjs",
    "tests/unit/f1-dev-tools-codex.test.mjs", "tests/unit/agent-output.test.mjs", "tests/unit/mcp-stdio-host.test.mjs",
  ]);
  assert.equal(ownedLine("Files (OWNED): `a/b.mjs` (e.g. `a/c.mjs` too)"), "`a/b.mjs` (e.g. `a/c.mjs` too)", "a lowercase continuation is not a sentence end");
  assert.equal(ownedLine("Files (OWNED): `a/b.Mjs`, `c/d.mjs`."), "`a/b.Mjs`, `c/d.mjs`.", "a dot inside backticks or at the end cuts nothing");
});

// ── #11418 m1: a `Not owned` line never folds its tests into OWNED ──
test("specFromIssue: OWNED leaves out the tests a Not owned line names (#11418 m1)", () => {
  // Real paths (docs-integrity reads backticked paths in source): the Not owned one stands for the issue's `x.test.mjs`.
  const body = "Fix the thing.\n\nFiles (OWNED): `tools/ci/brief.mjs`, `tests/unit/brief.test.mjs`\nNot owned: `tests/unit/brief-r2.test.mjs`\nSee also `tests/unit/assert-match-ratchet.test.mjs`.\n";
  const r = specFromIssue(ISSUE(11400, body), { tip: TIP, skills: SKILLS });
  assert.ok(r.spec, JSON.stringify(r));
  assert.deepEqual(r.spec.owned, ["tools/ci/brief.mjs", "tests/unit/brief.test.mjs", "tests/unit/assert-match-ratchet.test.mjs"], "the Not owned test stays out");
  const inline = specFromIssue(ISSUE(11401, "Files (OWNED): `tools/ci/brief.mjs`; not owned (sibling): `tests/unit/brief-r2.test.mjs`\n"), { tip: TIP, skills: SKILLS });
  assert.deepEqual(inline.spec.owned, ["tools/ci/brief.mjs"], "a label mid-line cuts the rest of that line");
});

// ── #11418 m2: the brief names the launching account; send/orchestrator route by --account ──
test("#13549 I4: a fleet TASK brief names skill fleet on line 1; a worker or a plain read-only TASK keeps BRIEF_HEADER", () => {
  for (const role of ["hunter", "planner", "groomer", "retro"]) {
    const line1 = renderBrief({ ...KIND_SPECS.TASK, role }).split("\n")[0];
    assert.ok(line1.startsWith(BRIEF_HEADER) && /skill `fleet`/.test(line1), `${role}: ${line1}`);
  }
  assert.equal(briefHeader({ ...KIND_SPECS.TASK, role: "pr-sentinel" }), `${BRIEF_HEADER} ${FLEET_FIRST}`, "the sentinel");
  assert.equal(briefHeader({ ...KIND_SPECS.TASK, role: "pr-shepherd", readOnly: false }), `${BRIEF_HEADER} ${FLEET_FIRST}`, "the shepherd");
  assert.equal(briefHeader({ ...KIND_SPECS.TASK, role: "auditor" }), BRIEF_HEADER, "SURVEY_LINE TASK: no fleet page");
  assert.equal(renderBrief(SPEC).split("\n")[0], BRIEF_HEADER, "an ISSUE worker");
});

test("#13549 I7: send with no --account takes the env's account and names it; the default pick says so", () => {
  const j = JSON.parse(read("tests/data/fleet-roles.json"));
  const other = Object.keys(j.accounts).find((k) => k !== j.default);
  const blk = (session, account, at) => `\`\`\`orchestrator\nsession: ${session}\naccount: ${account}\nenv-role: orchestrator\ntriggers: trig_a\nat: ${at}\n\`\`\`\n`;
  const texts = [blk("session_other", other, "2026-12-12T01:00:00Z"), blk("session_dflt", j.default, "2026-12-12T03:00:00Z")];
  const api = (q) => (q.includes("/comments") ? { json: texts.map((body, i) => ({ id: i + 1, body, user: { login: "brycejmurrin" } })) } : { json: { comments: texts.length } });
  const run = (argv, env) => { const out = []; const code = main(argv, { log: (l) => out.push(l), env, api }); return { code, out }; };
  const viaEnv = run(["send", "orchestrator", "x"], { APEX_ACCOUNT: other });
  assert.equal(viaEnv.code, 0, viaEnv.out.join("\n"));
  assert.equal(viaEnv.out[0], "session_other", "APEX_ACCOUNT routes that account's block");
  assert.equal(viaEnv.out[3], `account: ${other} (APEX_ACCOUNT)`, "after the message; the `= brief send` line is unchanged");
  assert.equal(JSON.parse(run(["send", "orchestrator", "x", "--json"], { APEX_ACCOUNT: other }).out[0]).session_id, "session_other", "--json keeps its shape");
  const dflt = run(["send", "orchestrator", "x"], {});
  assert.equal(dflt.out[0], "session_dflt");
  assert.equal(dflt.out[3], `account: ${j.default} (default: no --account, APEX_ACCOUNT or APEX_ORCH_ENV; pass the brief's --account if it names another)`);
  assert.equal(run(["send", "orchestrator", "--account", other, "x"], {}).out[3], `account: ${other} (--account)`);
  assert.equal(accountNote({ key: null }), "", "a flat roles file: no note");
});

test("renderBrief writes the spec's account into the MESSAGE line; send --account routes that account's newest block (#11418 m2)", () => {
  assert.equal(lineOf(renderBrief({ ...SPEC, account: "h-2026-12-12" }), "MESSAGE ME ONLY WHEN:"), `MESSAGE ME ONLY WHEN: ${DEFAULT_REPORT.join(", ")} (send_message to the session \`node tools/ci/brief.mjs send orchestrator --account h-2026-12-12 "<msg>"\` prints; ${NO_PARENT})`);
  assert.equal(messageTarget(""), MESSAGE_TARGET, "no account: the bare route");
  assert.equal(messageTarget("x y`"), MESSAGE_TARGET, "a key that is not a plain token is never written into a command");
  const j = JSON.parse(read("tests/data/fleet-roles.json"));
  assert.ok(j.accounts["h-2026-12-12"] && j.default !== "h-2026-12-12", "fixture: h-2026-12-12 is a non-default account");
  const blk = (session, account, at) => `\`\`\`orchestrator\nsession: ${session}\naccount: ${account}\nenv-role: orchestrator\ntriggers: trig_a\nat: ${at}\n\`\`\`\n`;
  // The default account's block is the newest overall: an unscoped caller (env {}) would land there.
  const texts = [blk("session_hOld", "h-2026-12-12", "2026-12-12T01:00:00Z"), blk("session_hNew", "h-2026-12-12", "2026-12-12T02:00:00Z"), blk("session_dflt", j.default, "2026-12-12T03:00:00Z")];
  const run = (argv) => { const out = []; const code = main(argv, { log: (l) => out.push(l), env: {}, api: (q) => (q.includes("/comments") ? { json: texts.map((body, i) => ({ id: i + 1, body, user: { login: "brycejmurrin" } })) } : { json: { comments: texts.length } }) }); return { code, out }; };
  const sent = run(["send", "orchestrator", "--account", "h-2026-12-12", "x"]);
  assert.equal(sent.code, 0, sent.out.join("\n"));
  assert.equal(sent.out[0], "session_hNew", "that account's newest block, not the default's newer one");
  assert.equal(sent.out[2], "x", "the message is x: the flag and its value are not part of it");
  assert.equal(run(["send", "orchestrator", "x"]).out[0], "session_dflt", "without --account, env {} keeps the default account");
  assert.equal(run(["orchestrator", "--account", "h-2026-12-12"]).out[0], "session_hNew");
  const bad = run(["send", "orchestrator", "--account", "nobody", "x"]);
  assert.equal(bad.code, 3);
  assert.equal(bad.out[0], `= brief cannot-judge — account "nobody" is not in tests/data/fleet-roles.json (${Object.keys(j.accounts).join(" | ")})`);
});

// #11894 m2 (S4, Bryce 2026-12-14 06:41Z): the orchestrator rotates after its ROTATE_AT-th compaction in place (3, then 6 by D-082). The
// compact-resume hook runs `orch-restore --no-board` and surfaces only its LAST `= ` line, so ROTATE is that line.
test("#11894 m2: orch-restore counts compactions per session and prints ROTATE on the ROTATE_AT-th, not before", async () => {
  const { main: restore, countCompaction, rotateLine, ROTATE_AT } = await import("../../tools/ci/orch-restore.mjs");
  assert.equal(ROTATE_AT, 6);
  assert.deepEqual(countCompaction({}, "session_a"), { session: "session_a", count: 1 });
  assert.deepEqual(countCompaction({ compactions: { session: "session_old", count: 5 } }, "session_a").count, 1, "a successor restarts at 1");
  assert.equal(rotateLine({ session: "session_a", count: 2 }), null);
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "orch-compact-test-"));
  try {
    const empty = path.join(dir, "empty.json");
    fs.writeFileSync(empty, "[]");
    const hook = (env) => { const logs = []; const rc = restore(["--dir", path.join(dir, "orch"), "--no-board", "--offline", empty, empty, "--bus", empty],
      { log: (l) => logs.push(l), warn: () => {}, get: () => { throw new Error("offline"); }, env }); assert.equal(rc, 0); return logs; };
    const orch = { APEX_ROLE: "orchestrator", CLAUDE_CODE_REMOTE_SESSION_ID: "cse_orch1" };
    for (let n = 1; n < ROTATE_AT; n++) assert.ok(!hook(orch).some((l) => /ROTATE/.test(l)), `no ROTATE at compaction ${n}`);
    const last = hook(orch);
    assert.equal(last.at(-1).split(" (")[0], "= orch-restore ROTATE — compaction 6 in place for session_orch1");
    assert.ok(!hook({ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_sent1" }).some((l) => /ROTATE/.test(l)), "a non-orchestrator (sentinel) never counts");
    assert.ok(!hook({ ...orch, CLAUDE_CODE_REMOTE_SESSION_ID: "cse_orch2" }).some((l) => /ROTATE/.test(l)), "a successor starts over");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #12903: a Codex thread rotates at the orchestrator's count (D-082 parity); host-watch.md §Codex thread rotation names it.
test("#12903: CODEX_ROTATE_AT reuses ROTATE_AT and host-watch.md §Codex thread rotation names that count and its counter", async () => {
  const { ROTATE_AT, CODEX_ROTATE_AT } = await import("../../tools/ci/orch-restore.mjs");
  assert.equal(CODEX_ROTATE_AT, ROTATE_AT);
  const doc = fs.readFileSync(path.join(ROOT, ".claude/skills/steward/references/host-watch.md"), "utf8");
  const sec = doc.split("### Codex thread rotation")[1]?.split(/\n#{2,3} /)[0] ?? "";
  assert.ok(sec, "host-watch.md has a ### Codex thread rotation section");
  assert.equal(Number(/At its (\d+)(?:st|nd|rd|th)\s+compaction in one thread/.exec(sec)?.[1]), CODEX_ROTATE_AT);
  assert.ok(sec.includes("`compactions: <n>`"), "the counter line is named");
  assert.ok(sec.includes("`next: CONTINUE PR <n>`"), "the rotation leaves a CONTINUE line");
});

// D-081: an idle depth-1 anchor spawns every successor, so the lineage stays at depth 2.
const ANCHOR_LINE = "anchor: session_017Yzwxzh2pzVA1BoLQ6ydzw (depth 1; spawns every successor); backup session_017YzwxyJtYm9pLPw6RsjhnG\n";
test("anchor rotation: a block with anchor: parses anchor and anchorBackup; one without keeps its old shape", () => {
  const { blocks, problems } = parseOrchestratorBlocks(fullBlock("session_s", "2026-12-16T07:00:00Z", `lineage: 3/8\n${ANCHOR_LINE}`));
  assert.deepEqual(problems, []);
  assert.deepEqual([blocks[0].anchor, blocks[0].anchorBackup, blocks[0].anchorDepth], ["session_017Yzwxzh2pzVA1BoLQ6ydzw", "session_017YzwxyJtYm9pLPw6RsjhnG", 1]);
  const plain = parseOrchestratorBlocks(fullBlock("session_s", "2026-12-16T07:00:00Z")).blocks[0];
  assert.ok(!("anchor" in plain) && !("anchorBackup" in plain), "no anchor: line, no anchor fields");
  assert.deepEqual(parseAnchor("session_a1 (no backup named)"), { anchor: "session_a1", anchorBackup: "", anchorDepth: null });
  assert.deepEqual(parseAnchor("none"), { anchor: "", anchorBackup: "", anchorDepth: null });
  assert.deepEqual([...anchorIds(blocks)], ["session_017Yzwxzh2pzVA1BoLQ6ydzw", "session_017YzwxyJtYm9pLPw6RsjhnG"]);
});

test("anchor rotation: the next depth is the launcher's + 1 (2 for a depth-1 anchor, whatever this block's depth)", () => {
  const at = (lin, extra = "") => parseOrchestratorBlocks(fullBlock("session_s", "2026-12-16T07:00:00Z", `lineage: ${lin}\n${extra}`)).blocks[0];
  assert.deepEqual(nextDepth(at("3/8", ANCHOR_LINE)), { depth: 2, cap: 8, launcher: "anchor", session: "session_017Yzwxzh2pzVA1BoLQ6ydzw" });
  assert.equal(nextDepth(at("6/8", ANCHOR_LINE)).depth, 2);
  assert.equal(nextDepth(at("3/8", "anchor: session_anc (no depth stated)\n")).depth, 2, "an anchor with no depth note is depth 1");
  assert.deepEqual(nextDepth(at("3/8")), { depth: 4, cap: 8, launcher: "predecessor", session: "session_s" });
  assert.equal(nextDepth({ lineage: null }), null);
});

test("anchor rotation: freshRootNeed is null for a depth-6 block with a depth-1 anchor, unchanged without one", () => {
  const at = (extra) => parseOrchestratorBlocks(fullBlock("session_s", "2026-12-16T07:00:00Z", `lineage: 6/8\n${extra}`)).blocks[0];
  assert.equal(freshRootNeed(at(ANCHOR_LINE)), null);
  assert.equal(lineageLine(at(ANCHOR_LINE)), "lineage 6/8; anchor session_017Yzwxzh2pzVA1BoLQ6ydzw spawns the successor at 2");
  assert.equal(freshRootNeed(at("")), "start a fresh orchestrator from claude.ai: lineage 6/8 (at 8 the platform refuses create_session, create_trigger and send_later); its prompt links the newest hand-off on #1780");
  assert.equal(lineageLine(at("")), "lineage 6/8 — fresh root due (skill handoff, Orchestrator ending)");
  assert.equal(freshRootNeed(at("anchor: session_deep (depth 5)\n")), freshRootNeed(at("")), "an anchor at depth 5 spawns at 6: still due");
});

test("anchor rotation: reapActs never disables a trigger bound to an anchor or backup, even archived", () => {
  const blocks = parseOrchestratorBlocks(fullBlock("session_new", "2026-12-16T07:00:00Z", `lineage: 2/8\n${ANCHOR_LINE}`)).blocks;
  const triggers = [
    { id: "trig_anc", enabled: true, persistent_session_id: "session_017Yzwxzh2pzVA1BoLQ6ydzw", cron_expression: "0 * * * *" },
    { id: "trig_bak", enabled: true, persistent_session_id: "session_017YzwxyJtYm9pLPw6RsjhnG", run_once_at: "x" },
    { id: "trig_old", enabled: true, persistent_session_id: "session_old", cron_expression: "0 * * * *" },
  ];
  const sessions = [{ id: "session_017YzwxyJtYm9pLPw6RsjhnG", session_status: "SESSION_STATUS_ARCHIVED" }];
  assert.deepEqual(reapActs({ blocks, triggers, sessions }).map((a) => a.trigger), ["trig_old"]);
});

test("anchor rotation: lineage never lists an anchor as a worker; its spawned orchestrators stay orchestrators", () => {
  const texts = [fullBlock("session_A", "2026-12-16T06:00:00Z", `lineage: 2/8\n${ANCHOR_LINE}`), fullBlock("session_B", "2026-12-16T07:00:00Z", `lineage: 2/8\npredecessor: session_A\n${ANCHOR_LINE}`)];
  const sessions = [
    { id: "session_017Yzwxzh2pzVA1BoLQ6ydzw", parent_session_id: "session_R", status_bucket: "idle" },
    { id: "session_017YzwxyJtYm9pLPw6RsjhnG", parent_session_id: "session_A", status_bucket: "idle" },
    { id: "session_A", parent_session_id: "session_017Yzwxzh2pzVA1BoLQ6ydzw", status_bucket: "idle" },
    { id: "session_B", parent_session_id: "session_017Yzwxzh2pzVA1BoLQ6ydzw", status_bucket: "working" },
    { id: "session_b1", parent_session_id: "session_B", status_bucket: "working" },
  ];
  assert.deepEqual(lineageSessions({ blocks: parseOrchestratorBlocks(texts).blocks, sessions }).map((r) => r.id), ["session_b1"]);
});

test("anchor rotation: send anchor resolves the primary, --backup the backup; an anchor id is never redirected", () => {
  const texts = [block("session_old111", "2026-12-16T06:00:00Z"), block("session_new222", "2026-12-16T07:00:00Z").replace("at: ", ANCHOR_LINE + "at: ")].join("\n");
  const blocks = parseOrchestratorBlocks(texts).blocks;
  assert.equal(resolveRecipient("anchor", blocks).session, "session_017Yzwxzh2pzVA1BoLQ6ydzw");
  assert.equal(resolveRecipient("anchor", blocks, { backup: true }).session, "session_017YzwxyJtYm9pLPw6RsjhnG");
  assert.equal(resolveRecipient("session_017Yzwxzh2pzVA1BoLQ6ydzw", blocks).session, "session_017Yzwxzh2pzVA1BoLQ6ydzw", "an anchor is not a retired orchestrator");
  assert.equal(resolveRecipient("anchor", parseOrchestratorBlocks(block("session_new222", "2026-12-16T07:00:00Z")).blocks).code, "no-anchor");
  const noBackup = parseOrchestratorBlocks(block("session_n", "2026-12-16T07:00:00Z").replace("at: ", "anchor: session_only1 (depth 1)\nat: ")).blocks;
  assert.equal(resolveRecipient("anchor", noBackup, { backup: true }).code, "no-anchor");
  const run = (args) => { const out = []; const rc = main(["send", ...args, "--blocks", "b"], { log: (l) => out.push(l), read: () => texts, api: () => { throw new Error("no network"); } }); return [rc, out]; };
  const [rc, out] = run(["anchor", "SPAWN ORCH https://github.com/brycejmurrin/f1-game/issues/1780#issuecomment-1"]);
  assert.equal(rc, 0, out.join("\n"));
  assert.equal(out[0], "session_017Yzwxzh2pzVA1BoLQ6ydzw");
  assert.equal(out[2], "SPAWN ORCH https://github.com/brycejmurrin/f1-game/issues/1780#issuecomment-1");
  const [rcB, outB] = run(["anchor", "--backup", "SPAWN ORCH x", "--json"]);
  assert.equal(rcB, 0);
  assert.deepEqual(JSON.parse(outB[0]), { session_id: "session_017YzwxyJtYm9pLPw6RsjhnG", message: "SPAWN ORCH x" });
});

test("anchor rotation: lineage --next prints the successor's lineage from the newest block", () => {
  const files = { b: fullBlock("session_s", "2026-12-16T07:00:00Z", `lineage: 3/8\n${ANCHOR_LINE}`), p: fullBlock("session_s", "2026-12-16T07:00:00Z", "lineage: 3/8\n"), u: fullBlock("session_s", "2026-12-16T07:00:00Z") };
  const run = (f) => { const out = []; const rc = main(["lineage", "--next", "--blocks", f], { log: (l) => out.push(l), read: (x) => { if (!(x in files)) throw new Error(`ENOENT ${x}`); return files[x]; } }); return [rc, out]; };
  let [rc, out] = run("b");
  assert.equal(rc, 0, out.join("\n"));
  assert.equal(out[0], "2/8");
  assert.equal(out[1], "= brief lineage-next 2/8 — launcher: the anchor session_017Yzwxzh2pzVA1BoLQ6ydzw (SPAWN ORCH via `brief.mjs send anchor`); the successor writes `lineage: 2/8`");
  [rc, out] = run("p");
  assert.deepEqual([rc, out[0]], [0, "4/8"]);
  [rc, out] = run("u");
  assert.equal(rc, 1);
  assert.equal(out[0].split(" — ")[0], "= brief lineage-unknown");
});

// #12654: the block's sentinel:/shepherd: line is a fleet session's link (FLEET, not ORPHAN); anchors get their own rows.
test("lineage: block-named fleet sessions read FLEET, anchors are listed as ANCHOR rows (#12654)", () => {
  const texts = [fullBlock("session_old", "2026-12-15T20:00:00Z"),
    fullBlock("session_now", "2026-12-16T07:00:00Z", `predecessor: session_old\n${ANCHOR_LINE}sentinel: session_sent23\nshepherd: session_shep18\n`)];
  const sessions = [
    { id: "session_now", parent_session_id: "session_017Yzwxzh2pzVA1BoLQ6ydzw", status_bucket: "working" },
    { id: "session_017Yzwxzh2pzVA1BoLQ6ydzw", status_bucket: "idle", title: "anchor R1" },
    { id: "session_017YzwxyJtYm9pLPw6RsjhnG", session_status: "SESSION_STATUS_ARCHIVED", status_bucket: "completed", title: "anchor R2" },
    { id: "session_sent23", parent_session_id: "session_old", status_bucket: "working", title: "PR sentinel w-i · 23" },
    { id: "session_shep18", parent_session_id: "session_iosRoot", status_bucket: "idle", title: "PR shepherd w-i · 18" },
    { id: "session_w1", parent_session_id: "session_now", status_bucket: "working", title: "ISSUE 1" },
    { id: "session_w0", parent_session_id: "session_old", status_bucket: "working", title: "ISSUE 0" },
  ];
  const { blocks } = parseOrchestratorBlocks(texts);
  assert.deepEqual(lineageSessions({ blocks, sessions }).map((r) => [r.id, r.role, r.fleet || "-"]),
    [["session_sent23", "fleet", "sentinel"], ["session_shep18", "fleet", "shepherd"], ["session_w1", "worker", "-"], ["session_w0", "worker", "-"]]);
  assert.deepEqual(anchorRows({ blocks, sessions }).map((a) => [a.slot, a.state]), [["primary", "live"], ["backup", "archived"]]);
  const out = [];
  const files = { b: JSON.stringify(texts), s: JSON.stringify({ data: sessions }) };
  assert.equal(main(["lineage", "--blocks", "b", "--sessions", "s"], { log: (l) => out.push(l), read: (f) => files[f] }), 0);
  assert.deepEqual(out.slice(0, 6), [
    "ANCHOR session_017Yzwxzh2pzVA1BoLQ6ydzw primary idle — anchor R1",
    "ANCHOR session_017YzwxyJtYm9pLPw6RsjhnG backup ARCHIVED — anchor R2",
    "FLEET  session_sent23 working sentinel (block line) — PR sentinel w-i · 23",
    "FLEET  session_shep18 idle shepherd (block line) — PR shepherd w-i · 18",
    "CHILD  session_w1 working parent session_now — ISSUE 1",
    "ORPHAN session_w0 working parent session_old — ISSUE 0",
  ]);
  assert.equal(out[6], "= brief lineage — 4 live session(s) under the block chain, 1 under a predecessor (message them as the newest block's session_now), 2 fleet, 2 anchor(s) — one is gone: name a new anchor in the block and tell Bryce");
  const json = [];
  main(["lineage", "--blocks", "b", "--sessions", "s", "--json"], { log: (l) => json.push(l), read: (f) => files[f] });
  assert.deepEqual(JSON.parse(json[0]).anchors.map((a) => a.id), ["session_017Yzwxzh2pzVA1BoLQ6ydzw", "session_017YzwxyJtYm9pLPw6RsjhnG"]);
});

// #12906: `render --comment <issue>` posts a Codex lane's brief as ONE comment on its issue (Bryce pastes only
// `ISSUE <n>`); --dry-run prints it. The post is injected (postComment / ghComment's gh + run): no test writes to GitHub.
test("render --comment: one post of the send text under the marker; --dry-run prints the same body; refusals post nothing", () => {
  const C = { ...SPEC, tip: { state: "green", sha: "c1e4f959aaaa" } };
  const go = (argv, { spec = C, post } = {}) => {
    const out = [], posts = [];
    const rc = main(["render", "--spec", "s", "--no-hold", "--no-dup", "--no-tip", ...argv], { log: (l) => out.push(l), read: () => JSON.stringify(spec),
      listOpen: () => ({ json: [] }), readHold: () => null, env: {}, now: () => Date.parse("2026-11-25T03:00:00Z"),
      postComment: post || ((n, body) => { posts.push([n, body]); return { url: `https://h/${n}` }; }) });
    return { rc, out, posts };
  };
  const sent = go(["--comment", "6400"]);
  assert.equal(sent.rc, 0, sent.out.join("\n"));
  assert.equal(sent.posts.length, 1);
  const [n, body] = sent.posts[0], lines = body.split("\n");
  assert.deepEqual([n, lines[0], lines[3], lines[4]], ["6400", BRIEF_COMMENT_MARK, "````text", BRIEF_HEADER]);
  assert.equal(lines.some((l) => l.startsWith("LAUNCH:")), false, "the create_session block stays out of the comment");
  assert.equal(sent.out.at(-1), "= brief comment — posted the brief on #6400 (https://h/6400); Bryce pastes only `ISSUE 6400` into Codex");
  const dry = go(["--comment", "#6400", "--dry-run"]);
  assert.deepEqual([dry.rc, dry.posts.length, ...dry.out.slice(-2)], [0, 0, body.trimEnd(), "= brief comment dry-run — would POST repos/brycejmurrin/f1-game/issues/6400/comments (nothing written)"]);
  for (const argv of [["--comment", "abc"], ["--comment"], ["--comment", "6400", "--prompt-out", "x.txt"]]) assert.deepEqual([go(argv).rc, go(argv).posts.length], [2, 0], argv.join(" "));
  const mm = go(["--comment", "6401"]);
  assert.deepEqual([mm.rc, mm.posts.length, mm.out.at(-1)], [2, 0, "= brief comment-mismatch — the spec is ISSUE 6400; --comment names #6401"]);
  const failed = go(["--comment", "6400"], { post: () => ({ error: "HTTP 403" }) });
  assert.deepEqual([failed.rc, failed.out.at(-1)], [3, "= brief comment-failed — #6400: HTTP 403"]);
  const bad = go(["--comment", "6400"], { spec: { ...C, stopAt: undefined } });
  assert.deepEqual([bad.rc !== 0, bad.posts.length], [true, 0], "a spec render refuses posts nothing");
});

test("ghComment: one gh api REST POST, body on stdin; briefCommentBody fences a brief that holds ```", () => {
  const calls = [];
  const fake = (bin, args, opts) => { calls.push([bin, args, JSON.parse(opts.input)]); return { status: 0, stdout: JSON.stringify({ html_url: "https://h/1" }) }; };
  assert.deepEqual(ghComment("12906", "hi", { gh: "/fake/gh", run: fake }), { url: "https://h/1" });
  assert.deepEqual(calls, [["/fake/gh", ["api", "-X", "POST", "repos/brycejmurrin/f1-game/issues/12906/comments", "--input", "-"], { body: "hi" }]]);
  assert.deepEqual(ghComment("1", "x", { run: () => ({ status: 1, stderr: "HTTP 404\n" }) }), { error: "HTTP 404" });
  assert.deepEqual(ghComment("1", "x", { run: () => ({ error: new Error("ENOENT") }) }), { error: "ENOENT" });
  assert.equal(briefCommentBody("a\n```js\nx\n```\n", 7),
    `${BRIEF_COMMENT_MARK}\nBRIEF for \`ISSUE 7\` (\`brief.mjs render --comment\`; the newest such comment binds):\n\n\`\`\`\`text\na\n\`\`\`js\nx\n\`\`\`\n\`\`\`\`\n`);
});

test("#13184 D2: a third CONTINUE PR launch on one PR is refused without a split; split renders as SPLIT: and is CONTINUE-only", () => {
  const C = KIND_SPECS["CONTINUE PR"];
  const prior = [
    { id: "session_a", status_bucket: "completed", archived: true, tags: ["apex:pr-6349"], title: "x" },
    { id: "session_b", status_bucket: "failed", tags: [], title: "CONTINUE PR #6349 relaunch" },
    { id: "session_c", status_bucket: "working", tags: ["apex:pr-63490"], title: "CONTINUE PR 63490" },
    { id: "session_d", status_bucket: "working", tags: ["apex:issue-6349"], title: "ISSUE 6349" },
  ];
  assert.equal(RELAUNCH_CAP, 2);
  assert.equal(priorLaunches(6349, prior), 2, "tag or title, archived rows count; other PRs and the ISSUE launch do not");
  assert.equal(priorLaunches(6349, [prior[0], prior[0]]), 1, "one session counts once");
  assert.equal(relaunchRefusal(C, prior.slice(0, 1)), null, "one prior launch: the second goes");
  assert.equal(relaunchRefusal(C, prior).startsWith("= brief relaunch-refused — PR #6349 already had 2 CONTINUE launch(es)"), true);
  assert.equal(relaunchRefusal({ ...C, split: "only the tests/ half; js/ waits" }, prior), null);
  assert.equal(relaunchRefusal(KIND_SPECS.ISSUE, prior), null, "only a CONTINUE PR is capped");
  assert.deepEqual(specProblems({ ...C, split: "a\nb" }), ["split must be one line of text, and only on a CONTINUE PR (how this launch splits a twice-relaunched PR)"]);
  assert.deepEqual(specProblems({ ...KIND_SPECS.ISSUE, split: "x" }), ["split must be one line of text, and only on a CONTINUE PR (how this launch splits a twice-relaunched PR)"]);
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "brief-relaunch-test-"));
  try {
    const sf = path.join(dir, "sessions.json");
    fs.writeFileSync(sf, JSON.stringify({ data: prior }));
    const run = (spec) => { const out = []; const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold", "--sessions", sf], { log: (l) => out.push(l), read: () => JSON.stringify(spec) }); return [rc, out.join("\n")]; };
    let [rc, out] = run(C);
    assert.equal(rc, 1, out);
    assert.equal(out.split("\n").at(-1), relaunchRefusal(C, prior), "the reason is the last line");
    assert.equal(lineOf(out, "STOP AT:"), undefined, "a refused launch prints no brief");
    [rc, out] = run({ ...C, split: "only the tests/ half" });
    assert.equal(rc, 0, out);
    assert.equal(lineOf(out, "SPLIT:"), "SPLIT: only the tests/ half (this PR's third or later launch: work only this part, then hand off)");
    assert.equal(run(KIND_SPECS.ISSUE)[0], 0, "an ISSUE is not counted");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #13310 (Bryce 2026-12-17 ~19:52Z, "Caps that fit the window"): each role's STOP AT fires at least marginK under
// autocompact's low end; render writes the fitted cap, lint advises on a hand-written one past it.
test("#13310: per-role caps fit the window; render fits an over-window stopAt, a sentinel keeps its own, lint advises", () => {
  const ctx = contextCaps();
  assert.ok(ctx && ctx.autocompactK && ctx.marginK, "fleet-roles.json carries a context block");
  const ceiling = ctx.autocompactK - ctx.marginK;
  for (const [role, cap] of Object.entries(ctx.caps)) {
    if (cap == null || role === "sentinel") continue;
    assert.ok(stopAtK(cap, ctx.firstTurnK[role]) <= ceiling, `${role} cap ${cap} fits under ${ceiling}k`);
  }
  assert.equal(ctx.caps.sentinel, SENTINEL_STOP_AT, "R10 C2: fleet-roles.json caps the sentinel where brief.mjs does");
  assert.ok(stopAtK(ctx.caps.sentinel, 0) <= ceiling, "the sentinel's absolute cap fires before autocompact (it rotates, R10 C2)");
  assert.equal(stopAtK("start+150k", 100), 250);
  assert.equal(stopAtK("204k", 100), 204);
  assert.equal(stopAtK("later", 100), null);
  assert.deepEqual(["worker", "shepherd", "sentinel", "sync", "planner"].map((r) => capRole({ role: r === "worker" ? "worker" : r === "shepherd" ? "pr-shepherd" : r === "sentinel" ? "pr-sentinel" : r })), ["worker", "shepherd", "sentinel", "sync", "planner"]);
  assert.equal(capRole({ kind: "SYNC", role: "x" }), "sync");
  assert.deepEqual(fitStopAt({ role: "worker", stopAt: "start+200k" }, ctx, false).stopAt, ctx.caps.worker);
  assert.equal(fitStopAt({ role: "worker", stopAt: "start+80k" }, ctx, false).fitted, false, "a cap that fits stands");
  assert.equal(fitStopAt({ role: "worker", stopAt: "190k" }, ctx, false).stopAt, "190k");
  assert.equal(fitStopAt({ role: "worker", stopAt: "290k" }, ctx, false).stopAt, ctx.caps.worker, "an absolute past the ceiling is fitted too");
  assert.equal(fitStopAt({ role: "pr-sentinel", stopAt: SENTINEL_STOP_AT }, ctx).stopAt, SENTINEL_STOP_AT);
  assert.equal(fitStopAt({ role: "worker", stopAt: "start+150k" }, null).stopAt, "start+150k", "no context block: unchanged");
  assert.equal(lineOf(renderBrief({ ...SPEC, stopAt: "start+200k" }), "STOP AT:"), `STOP AT: ${WORKER_STOP()}`);
  const fw = ctx.firstTurnK.worker;
  assert.equal(stopAtAdvice("ISSUE 1\nROLE: worker\nSTOP AT: start+200k\n", ctx, false), `STOP AT: ${ctx.caps.worker} fits (start+200k resolves to ~${fw + 200}k, past the worker cap ${ceiling}k = autocompact ${ctx.autocompactK}k − ${ctx.marginK}k; tests/data/fleet-roles.json context, #13310)`);
  assert.equal(stopAtAdvice(`ISSUE 1\nROLE: worker\nSTOP AT: ${ctx.caps.worker}\n`, ctx, false), null);
  assert.equal(stopAtAdvice(`TASK s\nROLE: pr-sentinel\nSTOP AT: ${SENTINEL_STOP_AT}\n`, ctx), null);
});

// D-#13836 (#13836, 2026-12-19): the window numbers move together. autocompactK is the threshold a session reports
// (autocompact_state: effective_window = window − reserve, threshold = effective × pct), measured 210k on the 300k pin, 285k on the 400k pin since #13836;
// a new pin re-derives it here, and the cap test above then names every cap that no longer fits.
test("D-#13836: fleet-roles autocompactK is (windowK − reserveK) × autocompactPct, and the sentinel sits a margin under the ceiling", () => {
  const ctx = contextCaps();
  assert.equal(ctx.autocompactK, Math.floor((ctx.windowK - ctx.reserveK) * ctx.autocompactPct / 100), "autocompactK derives from the window pin");
  assert.equal(stopAtK(ctx.caps.sentinel, 0), ctx.autocompactK - 2 * ctx.marginK, "sentinel = autocompact − 2 × margin");
  for (const [role, cap] of Object.entries(ctx.caps)) {
    if (cap == null || role === "sentinel") continue;
    assert.ok(ctx.autocompactK - ctx.marginK - stopAtK(cap, ctx.firstTurnK[role]) < 5, `${role} cap ${cap} uses the room (within 5k of the ceiling)`);
  }
});

// #13441 (D-#13441, amends D-087; Bryce 2026-12-18 ~01:35Z picked "Both"): workers compact in place and stop at their
// 2nd compaction. fleet-roles.json context.compactStop holds the count; render writes the compaction form only while
// both hooks read it (compactStopLive), else the start+<N>k fallback.
test("#13441: compactStop roles stop at compaction N once the hooks read it; start+<N>k is the fallback", () => {
  const ctx = contextCaps();
  assert.deepEqual(ctx.compactStop, { worker: 2, sync: 2, planner: 2, groomer: 2, retro: 2 });
  for (const role of Object.keys(ctx.compactStop)) assert.ok(ctx.caps[role], `${role} keeps a start+<N>k fallback`);
  for (const role of ["shepherd", "sentinel", "orchestrator"]) assert.equal(ctx.compactStop[role], undefined, `${role} is unchanged`);
  const w = (stopAt, live, role = "worker") => fitStopAt({ role, stopAt }, ctx, live);
  assert.deepEqual(w("start+85k", true), { stopAt: "compaction 2 (fallback start+160k)", fitted: true, role: "worker", compactStop: 2, fallback: "start+160k", from: "start+85k" });
  assert.equal(w("compaction 1", true).stopAt, "compaction 1 (fallback start+160k)", "a tighter count stands");
  assert.equal(w("compaction 5", true).stopAt, "compaction 2 (fallback start+160k)", "a looser count is fitted");
  assert.equal(w("compaction 2 (fallback start+160k)", true).fitted, false);
  assert.equal(w("start+85k", true, "groomer").stopAt, "compaction 2 (fallback start+160k)");
  assert.equal(fitStopAt({ kind: "SYNC", role: "sync worker", stopAt: "start+85k" }, ctx, true).stopAt, "compaction 2 (fallback start+160k)");
  assert.equal(w("start+85k", false).stopAt, "start+85k", "hooks not live: the fallback");
  assert.equal(w("compaction 2", false).stopAt, "start+160k", "a compaction spec without the hooks falls back to the cap");
  assert.equal(w("start+85k", true, "pr-shepherd").stopAt, "start+85k", "the shepherd keeps its cap");
  assert.equal(w("140k", true, "pr-sentinel").stopAt, "140k", "the sentinel keeps its own");
  // the brief line is one context-cap.py and lint read
  const line = "STOP AT: compaction 2 (fallback start+160k)";
  assert.deepEqual(lintBrief(renderBrief(SPEC).replace(/^STOP AT:.*$/m, line)), [], "lint accepts the compaction form");
  assert.equal(stopAtAdvice(`ISSUE 1\nROLE: worker\n${line}\n`, ctx, true), null);
  assert.match(stopAtAdvice("ISSUE 1\nROLE: worker\nSTOP AT: start+85k\n", ctx, true), /^STOP AT: compaction 2 \(fallback start\+160k\) fits \(a worker compacts in place/);
  assert.match(stopAtAdvice(`ISSUE 1\nROLE: worker\n${line}\n`, ctx, false), /^STOP AT: start\+160k fits \(compaction 2 needs the compact-stop hooks live/);
  // spec shape: the compaction form is a valid stopAt; a sentinel may not carry it (it rotates at an absolute cap)
  assert.ok(!specProblems({ ...SPEC, stopAt: "compaction 2" }).some((p) => /stopAt/.test(p)));
  assert.ok(specProblems({ ...SPEC, stopAt: "compaction 0" }).some((p) => /stopAt must read/.test(p)));
  assert.match(sentinelStopProblem({ role: "pr-sentinel", stopAt: "compaction 2" }) || "", /must be absolute/);
  assert.equal(sentinelStopProblem({ role: "pr-sentinel", stopAt: "140k" }), null);
  // compactStopLive: both hooks must carry the mark
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "compact-live-test-"));
  try {
    for (const f of COMPACT_STOP_HOOKS) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), "old hook"); }
    assert.equal(compactStopLive(dir), false);
    fs.writeFileSync(path.join(dir, COMPACT_STOP_HOOKS[0]), `// ${COMPACT_STOP_MARK} <N>`);
    assert.equal(compactStopLive(dir), false, "one hook alone is not live");
    fs.writeFileSync(path.join(dir, COMPACT_STOP_HOOKS[1]), `# ${COMPACT_STOP_MARK} <N>`);
    assert.equal(compactStopLive(dir), true);
    assert.equal(compactStopLive(path.join(dir, "nope")), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// R10 C4/C5 (#13426): a groomer's scope is the drift list, a retro's STOP AT never exceeds its cap.
test("R10: a groomer needs a #<n> drift scope; a retro STOP AT fits to start+100k", () => {
  const now = Date.parse("2026-12-18T02:00:00Z");
  const groom = { ...launchSpec("sentinel"), slug: "groom-r10", role: "groomer", env: "groomer", scope: "every ready issue" };
  assert.equal(groomerScopeProblem({ role: "groomer", scope: "every ready issue" }).startsWith("a groomer's scope is the ready-sweep drift list"), true);
  assert.equal(groomerScopeProblem({ role: "groomer", scope: "the ready queue" }) != null, true, "no #<n> named");
  assert.equal(groomerScopeProblem({ role: "groomer", scope: "ready-sweep drift: #12001, #12002" }), null);
  assert.equal(groomerScopeProblem({ role: "hunter", scope: "js/ai" }), null, "not a groomer");
  assert.ok(specProblems(groom, loadRoles(), { now }).some((p) => /drift list/.test(p)));
  const ctx = { autocompactK: 224, marginK: 20, firstTurnK: { retro: 100 }, caps: { retro: "start+100k" } };
  assert.equal(fitStopAt({ role: "retro", stopAt: "start+104k" }, ctx).stopAt, "start+100k", "under the window but past the retro cap");
  assert.equal(fitStopAt({ role: "retro", stopAt: "start+170k" }, ctx).stopAt, "start+100k");
  assert.equal(fitStopAt({ role: "retro", stopAt: "start+80k" }, ctx).stopAt, "start+80k");
  assert.equal(fitStopAt({ role: "hunter", stopAt: "start+104k" }, { ...ctx, firstTurnK: { worker: 100 }, caps: { worker: "start+100k" } }).stopAt, "start+104k", "a worker keeps the window rule");
});

// Retro R10 B6 (#13426): an orchestrator block with no `anchor:` left the successor's spawner unnamed; a block listing
// 2 of the 4 routines hid two lapsed ones. `lint --block` refuses both before the block is posted.
test("lint --block: refuses no anchor: and a partial triggers: list; `none` and a Codex block pass", () => {
  const four = "trig_f, trig_l, trig_r1, trig_r2";
  const KEY = JSON.parse(read("tests/data/fleet-roles.json")).default;
  const keyed = (t) => t.replace("account: acct", `account: ${KEY}`);
  const anchored = (t) => keyed(block("session_new", "2026-12-18T01:00:00Z", t)).replace("at: ", "anchor: session_anc (depth 1); backup session_bak\nat: ");
  // #15020 R20: an `account:` that is no fleet-roles key, and an `at:` past the clock (it would pin routing).
  const keys = Object.keys(JSON.parse(read("tests/data/fleet-roles.json")).accounts);
  assert.deepEqual(lintBlockText(anchored(four).replace(`account: ${KEY}`, "account: brycejmurrin")),
    [`block 0: account "brycejmurrin" is not a tests/data/fleet-roles.json account key (${keys.join(" | ")}; \`brief.mjs role orchestrator\` prints yours)`]);
  const now = Date.parse("2026-12-18T01:00:00Z");
  const b0 = { account: KEY, anchor: "session_anc", triggers: [], at: "2026-12-18T01:04:00Z" };
  assert.deepEqual(blockLint(b0, "triggers: none", { now }), [], "inside the clock-skew allowance");
  assert.deepEqual(blockLint({ ...b0, at: "2026-12-19T01:00:00Z" }, "triggers: none", { now }),
    ['at "2026-12-19T01:00:00Z" is in the future (a later `at:` pins routing to this block; write the UTC time now)']);
  assert.deepEqual(blockLint({ ...b0, account: "typo" }, "triggers: none", { now, accounts: null }), [], "a flat or unreadable roles file: no account check");
  assert.equal(lintBlockText(anchored(four).replace("2026-12-18T01:00:00Z", "2999-01-01T00:00:00Z")).length, 1, "lint --block reads the real clock");
  assert.deepEqual(lintBlockText(anchored(four)), []);
  assert.deepEqual(lintBlockText(anchored("none")), [], "a successor's first block writes triggers: none");
  assert.deepEqual(lintBlockText(keyed(block("session_new", "2026-12-18T01:00:00Z", four))), ["block 0: no `anchor:` line (D-081: name the anchor session and its backup; carry it forward unchanged)"]);
  assert.deepEqual(lintBlockText(anchored("trig_f, trig_l")), ["block 0: `triggers:` lists 2 id(s), not 4 (FULL, LIGHT, two REQUESTS; write `triggers: none` before they exist)"]);
  assert.deepEqual(lintBlockText("no fence here"), ["no ```orchestrator block in the file"]);
  assert.deepEqual(blockLint({ host: "codex", triggers: [] }, ""), [], "a Codex block (D-083) has no routines and no anchor");
  const out = [];
  assert.equal(main(["lint", "--block", "f"], { log: (l) => out.push(l), read: () => keyed(block("session_new", "2026-12-18T01:00:00Z", "trig_x")) }), 1);
  assert.equal(out.at(-1), "= brief lint-refused — 2 block problem(s)");
  assert.equal(main(["lint", "--block", "f"], { log: () => {}, read: () => anchored(four) }), 0);
  assert.equal(main(["lint", "--block"], { log: () => {} }), 2);
});

// Retro R10 B7: one routine count (routines.md: four), and reap says how many of the newest block's are armed.
test("routinesArmed: k of ROUTINE_TRIGGERS from the enabled page; reap prints it only with --triggers", () => {
  assert.equal(ROUTINE_TRIGGERS, 4);
  const b = { triggers: ["trig_f", "trig_l", "trig_r1", "trig_r2"] };
  assert.equal(routinesArmed(b, [{ id: "trig_f", enabled: true }, { id: "trig_l" }, { id: "trig_r1", enabled: false }, { id: "trig_x" }]).k, 2);
  assert.equal(routinesArmed(b, b.triggers.map((id) => ({ id }))).line, "= routines 4/4 armed (the newest block's ids on the enabled list_triggers page)");
  assert.equal(routinesArmed(null, []), null);
  assert.equal(routinesArmed(b, null), null);
  const docs = fs.readFileSync(path.join(ROOT, ".claude/skills/dispatcher/references/rotation.md"), "utf8");
  const ex = parseOrchestratorBlocks([docs]).blocks.at(-1);
  assert.equal(ex.triggers.length, ROUTINE_TRIGGERS, "rotation.md's example block lists every routine");
  assert.deepEqual(lintBlockText(docs), [], "the docs' example block passes the block lint");
});

// #15020 R20, R22, R23, R24: the rotation pages agree with each other and with fleet-roles.json.
test("rotation pages: the example block's account is a key, ANCHOR-GONE has one instruction, SPAWNED has a deadline, the shepherd cap is the file's", () => {
  const j = JSON.parse(read("tests/data/fleet-roles.json"));
  const rotation = read(".claude/skills/dispatcher/references/rotation.md");
  const routines = read(".claude/skills/dispatcher/references/routines.md");
  const shepherd = read(".claude/skills/fleet/references/shepherd.md");
  const ex = parseOrchestratorBlocks([rotation]).blocks.at(-1);
  assert.ok(Object.hasOwn(j.accounts, ex.account), `rotation.md's example block says account: ${ex.account}, not a fleet-roles key`);
  // R22: one instruction on ANCHOR-GONE. rotation.md step 3 is its home (one PushNotification after, never an ask);
  // routines.md says the same and links there, where it said "no message to Bryce".
  const count = (text, needle) => text.split(needle).length - 1;
  const step3 = rotation.slice(rotation.indexOf("3. **Depth.**"), rotation.indexOf("4. **Successor.**"));
  const home = step3.slice(step3.indexOf("On `ANCHOR-GONE`"), step3.indexOf("Only when the anchor AND its backup"));
  const gone = routines.slice(routines.indexOf("`ANCHOR-GONE <id>`")).split("\n").slice(0, 3).join(" ").split(" Read each live worker")[0];
  assert.deepEqual([home, gone].map((t) => [count(t, "one PushNotification"), count(t, "no message to Bryce")]), [[1, 0], [1, 0]]);
  assert.equal(count(gone, "[rotation.md](rotation.md)"), 1, "routines.md links the home");
  // R23: the wait for SPAWNED, its one retry through the backup, and the successor's block each carry a deadline.
  const step4 = rotation.slice(rotation.indexOf("4. **Successor.**"), rotation.indexOf("5. **No message to Bryce**"));
  const waits = step4.slice(step4.indexOf("Wait for `SPAWNED <title>`"), step4.indexOf("Without an anchor line"));
  assert.deepEqual([...waits.matchAll(/(at most|wait|due within) (\d+) min/g)].map((m) => `${m[1]} ${m[2]}`), ["at most 10", "wait 10", "due within 15"]);
  assert.equal(count(waits, "`--backup`"), 1);
  assert.equal(count(waits, "`ANCHOR-GONE`"), 1, "no SPAWNED after both sends has a branch");
  // R24: every start+<N>k the shepherd page states is the fleet-roles cap.
  const caps = [...shepherd.matchAll(/start\+\d+k/g)].map((m) => m[0]);
  assert.ok(caps.length >= 2);
  assert.deepEqual([...new Set(caps)], [j.context.caps.shepherd]);
});

test("#13685 1: the Board pages come in one prefetch round; send orchestrator routes the same with a block on an older page", () => {
  const count = 250, newer = "session_newerAAA", older = "session_olderBBB";
  const pages = [null, ...[1, 2, 3].map((p) => Array.from({ length: Math.min(100, count - (p - 1) * 100) }, (_, i) => ({ id: (p - 1) * 100 + i + 1, body: "chat", user: { login: "brycejmurrin" } })))];
  // The newest declared rotation sits on page 1; page 3 (the newest page) holds an older-declared block.
  pages[1][5].body = fullBlock(newer, "2026-12-18T12:00:00Z");
  pages[3][10].body = fullBlock(older, "2026-12-18T09:00:00Z");
  const pageOf = (p) => Number(/page=(\d+)$/.exec(p)?.[1]);
  const serial = [];
  const api = (p) => { serial.push(p); return pageOf(p) ? { json: pages[pageOf(p)] } : { json: { comments: count } }; };
  const rounds = [];
  const prefetch = (paths) => { rounds.push(paths); return new Map(paths.map((p) => [p, { json: pages[pageOf(p)] }])); };
  const send = (o) => { serial.length = 0; const out = []; assert.equal(main(["send", "orchestrator", "m", "--json"], { api, log: (l) => out.push(l), env: {}, ...o }), 0, out.join("\n")); return JSON.parse(out[0]).session_id; };
  assert.equal(send({ prefetch: null }), newer, "the serial read routes to the newest declared block");
  assert.equal(serial.filter(pageOf).length, 3);
  assert.equal(send({ prefetch }), newer, "the prefetched read routes to the same session");
  assert.deepEqual(rounds, [[1, 2, 3].map((p) => `issues/${ORCH_ISSUE}/comments?per_page=100&page=${p}`)], "one round, every page");
  assert.deepEqual(serial, [`issues/${ORCH_ISSUE}`, `issues/${ORCH_ISSUE}`], "only the count reads stay serial");
  // A round that misses a page leaves it to the serial read; a short prefetched page restarts the read like a serial one.
  const miss = (paths) => new Map(paths.filter((p) => pageOf(p) !== 2).map((p) => [p, { json: pages[pageOf(p)] }]));
  assert.equal(send({ prefetch: miss }), newer);
  assert.deepEqual(serial.filter(pageOf).map(pageOf), [2]);
  let short = 1;
  const stale = (paths) => new Map(paths.map((p) => [p, { json: pageOf(p) === 3 && short-- > 0 ? pages[3].slice(0, 40) : pages[pageOf(p)] }]));
  const r = fetchBoardTexts({ api, prefetch: stale });
  assert.equal(r.error, undefined, "the stale round is re-read whole");
  assert.equal(r.texts.length, count);
  assert.equal(fetchBoardTexts({ api, prefetch: () => null }).texts.length, count, "a round that cannot run falls back to serial");
});

test("#13685 1: boardPrefetch sends full URLs with the Board ETag store and maps answers back to paths", () => {
  const store = new Map(), saved = [];
  const paths = [`issues/${ORCH_ISSUE}/comments?per_page=100&page=1`, `issues/${ORCH_ISSUE}/comments?per_page=100&page=2`];
  const got = boardPrefetch(paths, { file: "f", load: () => store, save: (s, f) => saved.push([s, f]),
    batch: (urls, o) => { assert.equal(o.store, store); assert.ok(urls.every((u) => u.startsWith("https://api.github.com/repos/"))); return new Map([[urls[0], { json: [1], cached: true }]]); } });
  assert.deepEqual([...got.keys()], [paths[0]], "a page the round missed is absent, for the serial read");
  assert.deepEqual(saved, [[store, "f"]]);
  assert.equal(boardPrefetch(paths, { file: "f", load: () => store, save: () => assert.fail("no save"), batch: () => null }), null);
});

// #13288 R10 (issue #13611): `dup` reports a session on the address that never ran a turn; it stays information.
test("dup: a zero-turn session on the address prints ZERO-TURN beside the verdict", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const sessions = [
    { id: "session_zero1", title: "ISSUE 6400 for orchestrator", tags: [], status_bucket: "completed", created_at: "2026-12-17T11:00:00Z", updated_at: "2026-12-17T11:00:00Z" },
    { id: "session_ran01", title: "ISSUE 6400", tags: [], status_bucket: "completed", created_at: "2026-12-17T10:00:00Z", updated_at: "2026-12-17T11:00:00Z" },
    { id: "session_zero2", title: "ISSUE 64001", tags: [], status_bucket: "completed", created_at: "2026-12-17T11:00:00Z", updated_at: "2026-12-17T11:00:00Z" },
  ];
  assert.deepEqual(zeroTurnLines({ kind: "ISSUE", number: 6400, sessions, now }),
    ["ZERO-TURN session_zero1 (completed; updated_at 0 s after created_at) on ISSUE 6400: a launch that never ran a turn → relaunch (it did no work) or drop the address"]);
  const fresh = new Date(Date.now() - 30 * 60e3).toISOString();
  const file = path.resolve("artifacts/tmp/brief-zero-turn-sessions.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([{ id: "session_zero3", title: "TASK plan-ui", tags: [], status_bucket: "completed", created_at: fresh, updated_at: fresh }]));
  const out = [];
  assert.equal(main(["dup", "--task", "plan-ui", "--sessions", file], { log: (l) => out.push(l), listOpen: () => ({ json: [] }), readHold: () => null }), 0);
  assert.ok(out.some((l) => l.startsWith("ZERO-TURN session_zero3 ")), out.join("\n"));
});

// #14039 m3: STATE reads the live lease and train at render; a spec with an unexpanded `$(` is refused.
import { unexpandedShellFields, liveStateParts, withLiveState } from "../../tools/ci/brief.mjs";

test("#14039 m3: unexpandedShellFields names every field carrying `$(`", () => {
  assert.deepEqual(unexpandedShellFields(CONT), []);
  assert.deepEqual(unexpandedShellFields({ task: "x", state: "$(cmd)", owned: ["a", "$(ls)"] }), ["state", "owned.1"]);
  assert.deepEqual(unexpandedShellFields({ task: "costs $5 (cheap)" }), [], "a bare $ is not a substitution");
});

test("#14039 m3: render refuses a spec containing `$(`", () => {
  const out = [];
  const rc = main(["render", "--spec", "s.json", "--no-dup", "--no-hold"], { log: (l) => out.push(l), read: () => JSON.stringify({ model: "inherited", ...CONT, state: "head $(git rev-parse HEAD)" }), listOpen: () => ({ json: [] }) });
  assert.equal(rc, 1);
  assert.equal(out.at(-1), "= brief spec-refused — unexpanded `$(` in state: run the substitution and paste its output");
});

const handoffBody = (owner) => "x\n```handoff\nnext: ship\nowner: " + owner + "\n```\n";
const trainBody = (cars) => `<!-- merge-train ${JSON.stringify({ base: "a".repeat(40), cars })} -->`;

test("#14039 m3: liveStateParts reads the PR's lease and the open train carrying it", () => {
  const pulls = [
    { number: 8526, body: handoffBody("cloud:session_01X until 2026-12-20T09:00:00Z") },
    { number: 9000, body: trainBody([{ pr: 8526, head: "b".repeat(40) }, { pr: 8000, head: "c".repeat(40) }]) },
    { number: 9001, body: trainBody([{ pr: 8000, head: "c".repeat(40) }]) },
  ];
  assert.deepEqual(liveStateParts(CONT, pulls), [
    "live lease: cloud:session_01X until 2026-12-20T09:00:00Z",
    "live train: #9000 carries #8526 at bbbbbbb (never push while it runs)",
  ]);
  assert.deepEqual(liveStateParts(CONT, []), ["live: PR #8526 not open"]);
  assert.deepEqual(liveStateParts({ ...CONT, kind: "ISSUE" }, pulls), [], "an ISSUE brief has no PR to read");
  assert.equal(withLiveState({ ...CONT, state: "spec says" }, ["live lease: -"]).state, "spec says; live lease: -");
  assert.equal(withLiveState(CONT, []), CONT);
});

test("#14039 m3: render prints the live lease in STATE; --no-state keeps the spec's", () => {
  const pulls = [{ number: 8526, body: handoffBody("released cloud:session_01X") }];
  const run = (extra) => { const out = []; main(["render", "--spec", "s.json", "--no-dup", "--no-hold", "--no-tip", ...extra], { log: (l) => out.push(l), read: () => JSON.stringify({ model: "inherited", ...CONT, branch: "claude/x" }), listOpen: () => ({ json: pulls }) }); return out.join("\n"); };
  const state = (t) => t.split("\n").find((l) => l.startsWith("STATE: "));
  assert.equal(state(run([])).startsWith("STATE: live lease: released cloud:session_01X; "), true);
  assert.equal(state(run(["--no-state"])).includes("live lease"), false);
});

// #15015 m2: a block dated 2026-12-19 resolved on 2026-12-25, exit 0, to a session that refused messages.
test("send orchestrator: an old block warns, an archived session is refused, an unknown flag is usage", () => {
  const dead = "session_dead111", at = "2026-12-19T06:00:00Z", now = () => Date.parse("2026-12-25T07:00:00Z");
  const files = { b: block(dead, at), live: JSON.stringify([{ id: dead, session_status: "SESSION_STATUS_RUNNING" }]), gone: JSON.stringify({ data: [{ id: "cse_dead111", session_status: "SESSION_STATUS_ARCHIVED" }] }),
    deadline: `${block(dead, "2026-12-25T06:30:00Z")}\nDEAD ${dead} quota — orchestrator seat\n` };
  const run = (args, o = {}) => { const out = []; const rc = main(["send", ...args], { log: (l) => out.push(l), read: (f) => { if (!(f in files)) throw new Error(`ENOENT ${f}`); return files[f]; }, api: () => { throw new Error("no network"); }, now, ...o }); return [rc, out]; };
  const [rc, out] = run(["orchestrator", "DONE #1", "--blocks", "b"]);
  assert.equal(rc, 0, "an old block still resolves: the warning is the signal");
  assert.equal(out[0], dead);
  assert.equal(out[2], "DONE #1");
  assert.equal(out.filter((l) => l.startsWith("warning: ")).length, 1, out.join("\n"));
  assert.ok(out.find((l) => l.startsWith("warning: ")).startsWith("warning: the block naming session_dead111 is 145 h old (at 2026-12-19T06:00:00Z; 24 h or more"), out.join("\n"));
  assert.equal(out.at(-1), `NEXT: send_message {session_id: "${dead}"}`);
  const [, json] = run(["orchestrator", "DONE #1", "--blocks", "b", "--json"]);
  assert.deepEqual(JSON.parse(json[0]), { session_id: dead, message: "DONE #1" }, "line 1 stays the JSON");
  assert.ok(json[1].startsWith("warning: the block naming"), json[1]);
  const fresh = run(["orchestrator", "DONE #1", "--blocks", "b"], { now: () => Date.parse(at) + 23 * 3600e3 })[1];
  assert.equal(fresh.filter((l) => l.startsWith("warning: ")).length, 0, "a block under a day old does not warn");
  const [, deadOut] = run(["orchestrator", "DONE #1", "--blocks", "deadline"]);
  assert.deepEqual(deadOut.filter((l) => l.startsWith("warning: ")), [`warning: #${ORCH_ISSUE} holds a \`DEAD ${dead}\` line: that seat was reported dead; check it with get_session before trusting the send`]);
  const [rcLive, liveOut] = run(["orchestrator", "DONE #1", "--blocks", "b", "--sessions", "live"]);
  assert.equal(rcLive, 0);
  assert.equal(liveOut[2], "DONE #1", "--sessions <page> is a flag, not message text");
  const [rcGone, goneOut] = run(["orchestrator", "DONE #1", "--blocks", "b", "--sessions", "gone"]);
  assert.equal(rcGone, 1);
  assert.ok(goneOut[0].startsWith("= brief archived-target — session_dead111 ") && goneOut[0].includes(" is archived on gone: it refuses messages, nothing to send"), goneOut[0]);
  assert.ok(!goneOut.some((l) => l.startsWith("NEXT: ")), "no send line for an archived target");
  assert.equal(run(["orchestrator", "DONE #1", "--blocks", "b", "--sessions", "nope"])[0], 3, "an unreadable page is cannot-judge");
  const [rcFlag, flagOut] = run(["orchestrator", "DONE #1", "--blocks", "b", "--session", "f.json"]);
  assert.equal(rcFlag, 2);
  assert.ok(flagOut[0].startsWith("= brief usage — send: unknown flag --session "), flagOut[0]);
  assert.equal(run(["orchestrator", "DONE #1 --flag-like words -- kept", "--blocks", "b"])[1][2], "DONE #1 --flag-like words -- kept", "a quoted message keeps its dashes");
  assert.equal(run(["orchestrator", "DONE #1", "--blocks", "b", "--sessions"])[0], 2, "--sessions needs its page");
});

// #15018 (hunt #15012 R8): a TASK, CONTINUE PR or DEPLOY-RED launch goes through the same route as an issue's.
test("launch --spec emits CREATE_SESSION for a TASK", () => {
  const files = { "t.json": JSON.stringify(KIND_SPECS.TASK), "i.json": JSON.stringify(KIND_SPECS.ISSUE), "bad.json": "{" };
  const d = (out) => ({ ...deps(ISSUE(1, ""), out), read: (f) => { if (!(f in files)) throw new Error(`ENOENT ${f}`); return files[f]; },
    api: (p) => (p.startsWith("issues?labels=batch") ? { json: [] } : { error: `unexpected ${p}` }) });
  const out = [];
  assert.equal(main(["launch", "--spec", "t.json", "--admit", "0", "--no-dup"], d(out)), 0);
  const text = out.join("\n");
  const cs = JSON.parse(out.find((l) => l.startsWith("CREATE_SESSION: ")).slice(16));
  assert.deepEqual(cs.tags, ["apex:task-hunt-orchestration"]);
  assert.equal(cs.title, `TASK hunt-orchestration: ${KIND_SPECS.TASK.task}`.slice(0, 120));
  assert.equal(cs.permission_mode, "auto");
  assert.equal(splitLaunch(text.slice(text.indexOf(BRIEF_HEADER), text.indexOf("\nCREATE_SESSION: "))).brief.trimEnd(), cs.prompt, "the prompt is the sent text");
  assert.deepEqual(lintBrief(cs.prompt), []);
  assert.equal(out.at(-1), "= brief launch TASK hunt-orchestration — pass CREATE_SESSION to create_session as is (prompt = the text above the LAUNCH: block)");
  // The admit gate holds for an ISSUE spec, and --admit is required: a launch never skips the gate by leaving it out.
  const o2 = [];
  assert.equal(main(["launch", "--spec", "i.json", "--admit", "0", "--no-dup"], d(o2)), 2);
  assert.ok(!o2.some((l) => l.startsWith("CREATE_SESSION")));
  const o3 = [];
  assert.equal(main(["launch", "--spec", "i.json", "--no-dup"], d(o3)), 2);
  assert.equal(o3[0].split("\n")[0], "launch --spec needs --admit <n> (status-board's admit line): without it the admit-0 gate is off");
  assert.equal(main(["launch", "--spec", "i.json", "--issue", "1", "--admit", "1"], d([])), 2, "--spec or --issue, never both");
  assert.equal(main(["launch", "--spec", "bad.json", "--admit", "1"], d([])), 3);
  assert.equal(main(["launch", "--spec", "i.json", "--admit", "1", "--attended"], d([])), 2);
});

// ── #15019 (hunt #15012 R5-R7, R10, R11, R42) ──
import { reapStop } from "../../tools/ci/lib/roles.mjs";
import { intakeStamp, OPEN_BATCH_SEARCH, INTAKE_PAUSE_AT as PAUSE_AT } from "../../tools/ci/lib/brief-from-issue.mjs";
import { readSessionsText as readRows } from "../../tools/ci/brief.mjs";

// R5: a hand-started seat ran `reap --triggers` while another seat's block was newest and was told to disable its own routines.
test("reap: never disables the calling session's own triggers", () => {
  const self = "session_01HandStartedSeat00000000";
  const { blocks } = parseOrchestratorBlocks([block(self, "2026-12-24T01:00:00Z", "trig_mine"), block("session_new", "2026-12-25T01:00:00Z")]);
  const triggers = [
    { id: "trig_mine", name: "FULL", enabled: true, cron_expression: "34 * * * *", persistent_session_id: self },
    { id: "trig_old", name: "LIGHT", enabled: true, cron_expression: "4 * * * *", persistent_session_id: "session_old" },
  ];
  assert.deepEqual(reapActs({ blocks, triggers, self }).map((a) => a.trigger), ["trig_old"], "the pure rows skip the caller's session");
  assert.equal(/^your block is not the newest \(session_new, 2026-12-25T01:00:00Z\)/.test(reapStop({ blocks, triggers, self })), true);
  assert.equal(reapStop({ blocks, triggers, self: "session_new" }), null, "the newest seat reaps");
  assert.equal(reapStop({ blocks, triggers, self: "session_worker" }), null, "a session with no block and no reaped trigger is not stopped");
  assert.equal(reapStop({ blocks, triggers, self: "" }), null);
  const lone = parseOrchestratorBlocks([block("session_new", "2026-12-25T01:00:00Z")]).blocks;
  assert.equal(/^your block is not the newest/.test(reapStop({ blocks: lone, triggers, self })), true, "a seat with no block yet whose routine would be reaped is stopped too");
  const files = { t: JSON.stringify(triggers), b: JSON.stringify(blocks.map((b) => ({ body: block(b.session, b.at, b.session === self ? "trig_mine" : undefined) }))), s: "[]" };
  const run = (argv, env) => { const out = []; const rc = main(argv, { log: (l) => out.push(l), read: (f) => files[f], env }); return [rc, out]; };
  for (const argv of [["reap", "--triggers", "t", "--blocks", "b", "--sessions", "s"], ["reap", "--blocks", "b", "--sessions", "s"]]) {
    const [rc, out] = run(argv, { CLAUDE_CODE_REMOTE_SESSION_ID: self.replace(/^session_/, "cse_") });
    assert.equal(rc, 1, out.join("\n"));
    assert.equal(out.some((l) => /^(disable|candidate) /.test(l)), false, "no act line is printed");
    assert.equal(/^= brief reap-stopped — your block is not the newest \(session_new, /.test(out.at(-1)), true);
  }
  const [rc, out] = run(["reap", "--triggers", "t", "--blocks", "b", "--sessions", "s"], { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_new" });
  assert.equal(rc, 0, out.join("\n"));
  assert.equal(out.filter((l) => l.startsWith("disable ")).length, 2, "another session still reads the full list");
});

// R6: render read the open-batch count for its gate and never told the hunter; STATE was hand-written text.
test("a hunter brief carries the live open-batch count and the re-read command", () => {
  const at = Date.parse("2026-12-25T07:03:20Z");
  const stamp = intakeStamp(12, at);
  assert.equal(stamp, `INTAKE: 12 open \`batch\` issue(s) at 2026-12-25T07:03Z (D-059 pauses intake at ${PAUSE_AT}). BEFORE FILING: re-read the count (\`${OPEN_BATCH_SEARCH}\`); it moves while you work.`);
  const hunter = { ...KIND_SPECS.TASK, tip: { state: "green", sha: "c1e4f959aaaa" } };
  const api = (p) => (p.startsWith("issues?labels=batch") ? { json: Array.from({ length: 12 }, (_, i) => ({ number: i })) } : { error: `unexpected ${p}` });
  const run = (spec) => { const out = []; const rc = main(["render", "--spec", "s", "--no-dup", "--no-hold", "--no-tip"], { log: (l) => out.push(l), read: () => JSON.stringify(spec), api, listOpen: () => ({ json: [] }), env: {}, now: () => at }); return [rc, out.join("\n")]; };
  const [rc, text] = run(hunter);
  assert.equal(rc, 0, text);
  const task = lineOf(splitLaunch(text).brief, "TASK:");
  assert.equal(task.includes(`on the Board. ${stamp} Owner check:`), true, task);
  const [prc, ptext] = run({ ...hunter, slug: "plan-tooling-15012", role: "planner", task: plannerTask15019() });
  assert.equal(prc, 0, ptext);
  const ptask = lineOf(splitLaunch(ptext).brief, "TASK:");
  assert.equal(ptask.includes("INTAKE: 12 open `batch` issue(s) at 2026-12-25T07:03Z"), true, ptask);
  assert.equal(ptask.split(OPEN_BATCH_SEARCH).length, 2, "a planner task that already carries the re-read command gets it once");
  const [wrc, wtext] = run({ ...SPEC, tip: hunter.tip });
  assert.equal(wrc, 0, wtext);
  assert.equal(wtext.includes("INTAKE:"), false, "a worker brief carries no intake stamp");
});
function plannerTask15019() { return `Plan hunt staging issue #15012 into ready-grade batches. before EACH filing re-read the open count (\`${OPEN_BATCH_SEARCH}\`) and stop filing at ${PAUSE_AT}.`; }

// R7: a stop or cap steer sent with no priority waits for the worker's turn to end (p90 7.5 min); `send` printed none.
test("send --priority now reaches the --json args and the NEXT line", () => {
  const files = { b: JSON.stringify([{ body: block("session_new", "2026-12-25T01:00:00Z") }]) };
  const run = (argv) => { const out = []; const rc = main(["send", "orchestrator", "STOP", "pushing", "--blocks", "b", ...argv], { log: (l) => out.push(l), read: (f) => files[f], env: {} }); return [rc, out]; };
  let [rc, out] = run(["--priority", "now", "--json"]);
  assert.equal(rc, 0, out.join("\n"));
  assert.deepEqual(JSON.parse(out[0]), { session_id: "session_new", message: "STOP pushing", priority: "now" });
  [rc, out] = run(["--priority", "now"]);
  assert.equal(rc, 0, out.join("\n"));
  assert.equal(out.at(-1), 'NEXT: send_message {session_id: "session_new", priority: "now"}');
  assert.equal(out.indexOf("STOP pushing") > 0, true, "the flag and its value stay out of the message");
  [rc, out] = run(["--json"]);
  assert.deepEqual(JSON.parse(out[0]), { session_id: "session_new", message: "STOP pushing" }, "no flag: no priority key");
  for (const bad of [["--priority", "urgent"], ["--priority"]]) assert.equal(run(bad)[0], 2, bad.join(" "));
  const page = fs.readFileSync(path.join(ROOT, ".claude/skills/dispatcher/references/other-hosts.md"), "utf8");
  assert.equal(/`brief\.mjs send <role> --priority now`/.test(page), true, "§Claude names the priority for a stop, cap or hold steer");
});

// R10: the duplicate-launch check read a raw saved list_sessions page as zero sessions, so a live duplicate passed.
test("readSessionsText reads ccr and content-block pages; unknown shape is cannot-judge", () => {
  const rows = [{ id: "session_live1", title: "ISSUE 6400: x", tags: [], status_bucket: "working" }];
  const ccr = JSON.stringify({ ccr: { data: rows, has_more: false } });
  for (const [name, text] of [["array", JSON.stringify(rows)], ["data", JSON.stringify({ data: rows })], ["sessions", JSON.stringify({ sessions: rows })],
    ["ccr", ccr], ["content blocks", JSON.stringify([{ type: "text", text: ccr }])], ["envelope", `<other-session>\n${ccr}\n</other-session>`]]) {
    assert.deepEqual(readRows(text).map((s) => s.id), ["session_live1"], name);
  }
  for (const bad of ['{"rows":[]}', '{"ccr":{"sessions":[]}}', "not json"]) assert.throws(() => readRows(bad), /list_sessions JSON/, bad);
  const file = path.resolve("artifacts/tmp/brief-15019-sessions.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const dup = (text) => { fs.writeFileSync(file, text); const out = []; const rc = main(["dup", "--issue", "6400", "--sessions", file], { log: (l) => out.push(l), listOpen: () => ({ json: [] }), api: NO_MERGED_API }); return [rc, out.at(-1)]; };
  assert.equal(/^= brief duplicate — ISSUE 6400: 1 already on it/.test(dup(JSON.stringify([{ type: "text", text: ccr }]))[1]), true);
  assert.equal(dup(ccr)[0], 1);
  const [rc, last] = dup('{"rows":[]}');
  assert.equal(rc, 3);
  assert.equal(/^= brief cannot-judge — .*list_sessions JSON/.test(last), true);
});

// R11: boardHold answered null for a failed Board GET, so render sent a brief with no `TIP: paused` and no warning.
test("render: an unread Board hold is reported, never treated as no hold", () => {
  const spec = { ...SPEC, tip: { state: "green", sha: "c1e4f959aaaa" } };
  const run = (api, extra = {}) => { const out = []; const rc = main(["render", "--spec", "s", "--no-dup", "--no-tip"], { log: (l) => out.push(l), read: () => JSON.stringify(spec), api, listOpen: () => ({ json: [] }), env: {}, ...extra }); return [rc, out.join("\n")]; };
  let [rc, text] = run(() => ({ error: "HTTP 502" }));
  assert.equal(rc, 0, text);
  assert.equal(lineOf(text, "warning:"), "warning: the Board #1780 HOLD ALL read FAILED (issue #1780: HTTP 502): a hold may stand and this brief does not say so; read the Board before sending, or re-run");
  [rc, text] = run(() => ({ error: "unasked" }), { readHold: () => { throw new Error("offline"); } });
  assert.equal(/HOLD ALL read FAILED \(offline\)/.test(lineOf(text, "warning:")), true);
  [rc, text] = run((p) => (p === "issues/1780" ? { json: { comments: 1 } } : { json: [{ id: 5, body: "hold-all: stop", html_url: "u" }] }));
  assert.equal(lineOf(splitLaunch(text).brief, "TIP:").startsWith("TIP: paused"), true, text);
  [rc, text] = run((p) => (p === "issues/1780" ? { json: { comments: 0 } } : { error: "unasked" }));
  assert.equal(text.includes("read FAILED"), false, "a Board with no comment is a read, not a failure");
});

// R42: `dup --issue <n>` on a pull request number printed "brief clear", exit 0.
test("dup --issue on a pull request number is refused, never clear", () => {
  const api = (p) => (/^issues\/\d+$/.test(p) ? { json: { created_at: "2026-12-01T00:00:00Z", pull_request: { url: "x" } } } : NO_MERGED_API(p));
  const out = [];
  const rc = main(["dup", "--issue", "15002"], { log: (l) => out.push(l), listOpen: () => ({ json: [] }), api });
  assert.equal(rc, 2, out.join("\n"));
  assert.equal(out.at(-1), "= brief not-an-issue — #15002 is a pull request: `dup --pr 15002` checks a CONTINUE PR launch");
  assert.equal(out.some((l) => l.startsWith("= brief clear")), false);
});
