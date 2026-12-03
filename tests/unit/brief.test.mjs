// @doc brief.mjs (retro 2026-11-25 item 10): render a worker brief from a spec with predicted human steps, lint a hand-written one, refuse a duplicate launch (PR 6349 was launched twice).
// Fleet roles (#7049, #6887 phases 2 + 5): skills name a role, never an env id; a literal id is refused; the rotation block parses and the reaper disables only stale triggers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { main, withHold, renderBrief, lintBrief, specProblems, predictSteps, duplicates, isLive, sessionTag, splitLaunch, DEFAULT_REPORT, ORCH_ADDRESS, ORCH_ISSUE, fetchBoardTexts, COUNT_FIRST } from "../../tools/ci/brief.mjs";
import { loadRoles, resolveRole, findEnvLiterals, parseOrchestratorBlocks, newestBlock, reapActs, isArchived, freshRootNeed, lineageLine, lineageSessions, FRESH_ROOT_AT } from "../../tools/ci/lib/roles.mjs";
import { launchableReady } from "../../tools/ci/ready-sweep.mjs";

const SPEC = {
  kind: "ISSUE", number: 6400, orchestrator: "session_017Yzwxzch8ixiVZuLUxQGt6", role: "worker", ask: "fix all of those", askAt: "2026-11-25 02:47Z",
  task: "the tip alarm posts tip-red on the Board", scope: "ONE PR, routine paths only",
  owned: ["tools/ci/tip-alarm.mjs", ".github/workflows/tip-alarm.yml", "tests/unit/tip-alarm.test.mjs"], forbidden: ["tools/ci/merge-gate.mjs"],
  stopAt: "start+150k", tip: { state: "paused", sha: "c1e4f9590000", note: "commit locally; open the PR after my tip-green: message" },
};

const lineOf = (text, prefix) => String(text).split("\n").find((l) => l.startsWith(prefix));

// #7432 U3: a hunt or review brief opens with a count-shaped step (caller counts first); a worker brief does not.
test("render: hunters, reviewers, auditors, verifiers and read-only briefs get the caller-count first step", () => {
  const first = (over) => renderBrief({ ...SPEC, ...over }).split("\n").filter((l) => l.startsWith("FIRST STEP:"));
  const rows = [["worker", {}, 0], ["code-hunter", {}, 1], ["pr-reviewer", {}, 1], ["auditor", {}, 1], ["finding-verifier", {}, 1],
    ["planner", { readOnly: true, owned: [] }, 1]];
  assert.deepEqual(rows.map(([role, over]) => first({ role, ...over }).length), rows.map(([, , n]) => n));
  assert.deepEqual(first({ role: "code-hunter" }), [COUNT_FIRST]);
  const lines = renderBrief({ ...SPEC, role: "code-hunter" }).split("\n");
  const taskAt = lines.findIndex((l) => l.startsWith("TASK:"));
  assert.equal(lines[taskAt + 1], COUNT_FIRST, "right after TASK");
  assert.deepEqual(lintBrief(renderBrief({ ...SPEC, role: "code-hunter" })).missing ?? lintBrief(renderBrief({ ...SPEC, role: "code-hunter" })), lintBrief(renderBrief(SPEC)).missing ?? lintBrief(renderBrief(SPEC)));
});

test("render: every required line, the predicted config-ok, the tip state and the session tag; and it lints clean", () => {
  const b = renderBrief(SPEC);
  assert.equal(b.split("\n")[0], "ISSUE 6400 for the orchestrator (the session `node tools/ci/brief.mjs orchestrator` prints). Load skill `steward` (Skill tool) first; it and AGENTS.md bind; this brief adds only task facts.");
  assert.ok(!/session_/.test(b), "a rendered brief names no orchestrator session: it rotates (#8019 A1)");
  assert.equal(lineOf(b, "HUMAN STEPS:"), "HUMAN STEPS: config-ok (routine: tools/ci/tip-alarm.mjs, .github/workflows/tip-alarm.yml): the orchestrator adds it after reading the diff; send the head sha once pushed");
  assert.equal(lineOf(b, "TIP:"), "TIP: paused at c1e4f959 — commit locally; open the PR after my tip-green: message");
  assert.equal(lineOf(b, "STOP AT:"), "STOP AT: start+150k");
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

test("lint: a brief without STOP AT or the tip state is refused, line by line", () => {
  const b = renderBrief(SPEC);
  const strip = (re) => b.split("\n").filter((l) => !re.test(l)).join("\n");
  assert.deepEqual(lintBrief(strip(/^STOP AT:/)), ["STOP AT: start+<N>k (context-cap.py reads this form)"]);
  assert.deepEqual(lintBrief(strip(/^TIP:/)), ["TIP: green|red|paused (the deploy tip's state at launch)"]);
  assert.deepEqual(lintBrief(b.replace(/^STOP AT:.*$/m, "STOP AT: when done")), ["STOP AT: start+<N>k (context-cap.py reads this form)"], "the cap must be a number");
  assert.deepEqual(lintBrief(b.replace(/^TIP:.*$/m, "TIP: red")), ["TIP: a red or paused tip names what to do until it is green (`TIP: red — …`)"]);
  assert.deepEqual(lintBrief(b.replace(/^TIP:.*$/m, "TIP: green")), [], "a green tip needs no note");
  assert.equal(lintBrief("ISSUE 5 do the thing").length, 8);
});

test("spec problems are named before anything is printed", () => {
  assert.deepEqual(specProblems(SPEC), []);
  const p = specProblems({ ...SPEC, kind: "PR", stopAt: "150", tip: { state: "red" }, owned: [] });
  assert.deepEqual(p, ["kind must be one of ISSUE | CONTINUE PR | DEPLOY-RED | TASK", 'stopAt must read "start+<N>k" (or "<N>k")',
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
  const run = (argv, pulls = []) => { const out = []; const rc = main(argv, { log: (l) => out.push(l), read, listOpen: () => ({ json: pulls }), readHold: () => null }); return [rc, out.join("\n")]; };
  let [rc, out] = run(["render", "--spec", "spec.json"]);
  assert.equal(rc, 0, out);
  assert.equal(out.split("\n")[0], "warning: no --sessions file: live sessions NOT checked (save list_sessions {mine:true} and pass it)");
  assert.equal(lineOf(out, "STOP AT:"), "STOP AT: start+150k");
  [rc, out] = run(["render", "--spec", "spec.json"], [{ number: 9, body: "Closes https://github.com/brycejmurrin/f1-game/issues/6400" }]);
  assert.equal(rc, 1);
  assert.equal(out.split("\n").at(-1), "= brief duplicate — ISSUE 6400: 1 already on it; do not launch");
  assert.equal(lineOf(out, "STOP AT:"), undefined, "a refused launch prints no brief");
  assert.equal(run(["render", "--spec", "spec.json", "--no-dup"], [{ number: 9, body: "Closes #6400" }])[0], 0, "--no-dup skips the check");
  assert.equal(run(["lint", "brief.txt"])[0], 0);
  files["bad.txt"] = files["brief.txt"].replace(/^STOP AT:.*\n/m, "");
  [rc, out] = run(["lint", "bad.txt"]);
  assert.equal(rc, 1);
  assert.equal(out.split("\n")[0], "missing: STOP AT: start+<N>k (context-cap.py reads this form)");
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
    assert.equal(brief.split("\n")[0], `${kind} ${kind === "TASK" ? "hunt-orchestration" : spec.number} for the orchestrator (${ORCH_ADDRESS}). Load skill \`steward\` (Skill tool) first; it and AGENTS.md bind; this brief adds only task facts.`);
    assert.deepEqual(lintBrief(brief), [], kind);
    assert.equal(launch.split("\n")[1], `  env: worker ("${loadRoles().worker.name}") · permission_mode auto · tags ["${tags[kind]}"]`, kind);
    assert.equal(sessionTag(kind, kind === "TASK" ? spec.slug : spec.number), tags[kind]);
  }
  const t = renderBrief(KIND_SPECS.TASK).split("\n");
  assert.equal(lineOf(t.join("\n"), "OWNED:"), "OWNED: none");
  assert.deepEqual(t.filter((l) => /^(EVIDENCE|STATE|STOP AND TELL ME|SCOPE):/.test(l)).map((l) => l.split(":")[0]), ["STATE", "STOP AND TELL ME", "SCOPE"], "the optional fields print before SCOPE");
  assert.equal(splitLaunch(t.join("\n")).brief.split("\n").at(-1), "SUBAGENTS: prior-art-scout, code-hunter per slice, finding-verifier", "SUBAGENTS: is the last line sent");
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
  const full = { ...KIND_SPECS.TASK, ask: "a", askAt: "t", evidence: "e", profile: "p" };
  assert.deepEqual(order(splitLaunch(text).brief), order(splitLaunch(renderBrief(full)).brief), "the fence is in the tool's line order");
  assert.equal(splitLaunch(text).launch.split("\n")[0], "LAUNCH: (create_session metadata; not part of the sent text)", "the fence shows the LAUNCH: block the tool prints");
  assert.deepEqual(fence.match(/\[\d+\]/g), ["[16]", "[6]", "[8]"], "the rank cites are kept");
});

test("report cadence: the default MESSAGE moments never ask for a merge; worker-prompt defers to the brief", () => {
  assert.deepEqual([...DEFAULT_REPORT], ["blocked", "refused (facts only)", "a decision is needed", "land added (PR open; GitHub merges)", "handing off"], "no \"merged\" moment: a worker ends at land");
  assert.equal(lineOf(renderBrief(SPEC), "MESSAGE ME ONLY WHEN:"), `MESSAGE ME ONLY WHEN: ${DEFAULT_REPORT.join(", ")} (send_message to ${ORCH_ADDRESS})`);
  assert.equal(lineOf(renderBrief({ ...SPEC, report: ["merged"] }), "MESSAGE ME ONLY WHEN:"), `MESSAGE ME ONLY WHEN: merged (send_message to ${ORCH_ADDRESS})`, "an explicit report list still wins");
  const wp = read("tools/ci/worker-prompt.md");
  assert.ok(!/at every\s+push/.test(wp), "worker-prompt has no 'at every push' report cadence");
});

// ── fleet roles (#7049) ──
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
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
  assert.deepEqual(specProblems({ ...RSPEC, env: "Z" }), ['env "Z" is not a role in tests/data/fleet-roles.json (worker | orchestrator)']);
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
  const bad = parseOrchestratorBlocks(["```orchestrator\nsession: nope\nenv-role: " + FAKE_ID + "\ntriggers: x\nat: soon\n```"], roles).problems;
  assert.deepEqual(bad, ["block 0: missing account:", 'block 0: session "nope" is not a session_… id',
    "block 0: names an env_… id: write the role (env-role: orchestrator)", 'block 0: trigger "x" is not a trig_… id', 'block 0: at "soon" is not a timestamp']);
  const pinned = parseOrchestratorBlocks(read(".claude/skills/handoff/SKILL.md"), roles);
  assert.equal(pinned.blocks.length, 1, "handoff SKILL.md carries ONE example ```orchestrator block");
  assert.deepEqual(pinned.problems, []);
  assert.equal(pinned.blocks[0].envRole, "orchestrator");
});

test("reaper: an enabled trigger bound to an archived session gives exactly one disable act", () => {
  const { blocks } = parseOrchestratorBlocks(block("session_new", "2026-11-27T01:00:00Z"));
  const triggers = [
    { id: "trig_dead", name: "FULL", enabled: true, cron_expression: "19 * * * *", persistent_session_id: "session_arch" },
    { id: "trig_a", name: "FULL", enabled: true, cron_expression: "19 * * * *", persistent_session_id: "session_new" },
    { id: "trig_off", enabled: false, cron_expression: "49 * * * *", persistent_session_id: "session_arch" },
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
  const triggers = [{ id: "trig_old", name: "LIGHT", enabled: true, cron_expression: "49 * * * *", persistent_session_id: "session_old" }];
  const sessions = [{ id: "session_old", status_bucket: "completed" }];
  assert.deepEqual(reapActs({ blocks, triggers, sessions }).map((a) => a.trigger), ["trig_old"]);
  assert.deepEqual(reapActs({ blocks: [], triggers, sessions }), []);
  const out = [];
  const files = { t: JSON.stringify(triggers), b: JSON.stringify([{ body: blocks.length ? block("session_new", "2026-11-27T01:00:00Z") : "" }]), s: JSON.stringify({ data: sessions }) };
  assert.equal(main(["reap", "--triggers", "t", "--blocks", "b", "--sessions", "s"], { log: (l) => out.push(l), read: (f) => files[f] }), 0);
  assert.deepEqual(out, ["disable trig_old (LIGHT) — recurring, bound to session_old, not the newest orchestrator block's session_new",
    "lineage unknown (the newest block has no lineage: line)", "= brief reap — 1 trigger(s) to disable (update_trigger enabled:false; log each act)"]);
});

// ── one address, lineage, rotation contract (#8019 A1, A2, B1) ──
const fullBlock = (session, at, extra = "") => `\`\`\`orchestrator\nsession: ${session}\naccount: acct\nenv-role: orchestrator\ntriggers: trig_a\n${extra}at: ${at}\n\`\`\`\n`;

test("lint refuses a literal orchestrator session on the address or MESSAGE ME line; elsewhere it is data", () => {
  const b = splitLaunch(renderBrief(SPEC)).brief;
  assert.deepEqual(lintBrief(b), []);
  const literal = b.replace(`(send_message to ${ORCH_ADDRESS})`, "(send_message session_id session_017YzwxwuLgCPdFKWcWqqGc5)");
  assert.deepEqual(lintBrief(literal), [`no literal orchestrator session (session_017YzwxwuLgCPdFKWcWqqGc5): write "${ORCH_ADDRESS}"; the orchestrator rotates (#8019)`]);
  const head = b.replace(`for the orchestrator (${ORCH_ADDRESS})`, "for orchestrator session_017YzwxwuLgCPdFKWcWqqGc5");
  assert.equal(lintBrief(head).length, 1, "the address line too");
  assert.deepEqual(lintBrief(b.replace("STATE:", "STATE: owner session_017Yzwxabcdef1 holds #12;").replace(/^STOP AT/m, "STATE: x\nSTOP AT")), [], "an id in STATE is evidence, not an address");
});

test("orchestrator: the newest block's session, from a saved file or #1780 over the API (walking back from the last page)", () => {
  const texts = [fullBlock("session_old", "2026-12-01T10:22:30Z", "lineage: 5/8\n"), "chat", fullBlock("session_new", "2026-12-01T16:41Z", "lineage: 6/8\nwatch: #7971, #7958\npredecessor: session_old (trig_x disabled)\n")];
  const out = [];
  assert.equal(main(["orchestrator", "--blocks", "b"], { log: (l) => out.push(l), read: () => JSON.stringify(texts.map((body) => ({ body }))) }), 0);
  assert.equal(out[0], "session_new", "line 1 is the id alone, for a script");
  assert.equal(out[1], "= brief orchestrator session_new — block at 2026-12-01T16:41Z; lineage 6/8 — fresh root due (skill handoff, Orchestrator ending)");
  assert.equal(out[2], "needs: start a fresh orchestrator from claude.ai: lineage 6/8 (at 8 the platform refuses create_session, create_trigger and send_later); its prompt links the newest hand-off on #1780");
  const calls = [];
  const api = (p) => { calls.push(p); return p === `issues/${ORCH_ISSUE}` ? { json: { comments: 250 } } : { json: p.endsWith("page=3") ? [{ body: "no block" }] : [{ body: texts[2] }] }; };
  assert.deepEqual(fetchBoardTexts({ api, newestOnly: true }).texts, [texts[2], "no block"]);
  assert.deepEqual(calls, [`issues/${ORCH_ISSUE}`, `issues/${ORCH_ISSUE}/comments?per_page=100&page=3`, `issues/${ORCH_ISSUE}/comments?per_page=100&page=2`], "stops at the first page holding a block");
  const out2 = [];
  assert.equal(main(["orchestrator"], { log: (l) => out2.push(l), api: () => ({ error: "no token" }) }), 3);
  assert.equal(main(["orchestrator", "--blocks", "b"], { log: () => {}, read: () => "no blocks here" }), 1);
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
  const real = "```orchestrator\nsession: session_017YzwxwuLgCPdFKWcWqqGc5\naccount: brycejmurrin\nenv-role: orchestrator (fresh lineage, depth 0; started by Bryce from claude.ai)\ntriggers: trig_01VyfDa2VbPiUNec1ZbpN12p (:19 FULL), trig_01PrVns7ExDMeYiks6X2jy39 (:49 LIGHT)\nat: 2026-12-01T16:41Z\n```";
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
  assert.equal(main(["lineage", "--blocks", "b"], { log: () => {}, read: (f) => files[f] }), 2, "--sessions is required");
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
