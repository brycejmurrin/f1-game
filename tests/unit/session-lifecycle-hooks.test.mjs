/* session-lifecycle-hooks.test.mjs — the compact SessionStart hook and the DEAD/CAP reporter
 * (.claude/hooks/compact-resume.mjs, session-report.mjs, their shared session-ctx.mjs, and the settings wiring).
 * gh is a stub (APEX_GH_BIN and first on PATH) that logs every call; git is a fixture repo per test.
 *
 * Run: node --test tests/unit/session-lifecycle-hooks.test.mjs   (< 5 s)
 */
import "../helpers/git-fixture-env.mjs";
import { initRepo, gitIn } from "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { firstUserText, handoffOf, isOrchestrator, isSubagent, roleOf, sessionId } from "../../.claude/hooks/session-ctx.mjs";
import { orchLines, render, SUBAGENT_LINE } from "../../.claude/hooks/compact-resume.mjs";
import { ROTATE_AT } from "../../tools/ci/orch-restore.mjs";
import { causeOf, endWorthReporting, lineOf } from "../../.claude/hooks/session-report.mjs";

const HOOKS = path.join(ROOT, ".claude/hooks");
const SESSION = "session_01TestWorker";
const BODY = [
  "## Plan", "- [x] one", "- [ ] **now:** wire the hook", "- [ ] land: after CI",
  "```handoff", "head: abcdef1", `owner: cloud:${SESSION} until 2026-12-04T12:00:00Z`, "next: CI", "```",
].join("\n");

/** A fixture: a git repo on `branch`, a gh stub answering the PR list with `pulls`, and its call log. */
function fixture({ branch = "claude/x", pulls = [] } = {}) {
  const dir = mkTmpDir("lifecycle-");
  initRepo(dir, { branch })("commit", "-q", "--allow-empty", "-m", "init");
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(dir, "pulls.json"), JSON.stringify(pulls));
  const log = path.join(dir, "gh.log");
  fs.writeFileSync(path.join(bin, "gh"), [
    "#!/usr/bin/env bash",
    `echo "ARGS $*" >> "${log}"`,
    'if [[ "$*" == *"body=@-"* ]]; then echo "STDIN $(cat)" >> "' + log + '"; echo "{}"; exit 0; fi',
    `if [[ "$*" == *"pulls?state=open"* ]]; then cat "${path.join(dir, "pulls.json")}"; exit 0; fi`,
    'echo "[]"',
  ].join("\n"), { mode: 0o755 });
  const env = {
    ...cleanEnv(), CLAUDE_PROJECT_DIR: dir, APEX_GH_BIN: path.join(bin, "gh"), PATH: `${bin}:${process.env.PATH}`,
    CLAUDE_CODE_REMOTE_SESSION_ID: SESSION.replace("session_", "cse_"), APEX_ROLE: "", APEX_SESSION_REPORT: "",
    // A launched container exports CLAUDE_CODE_CHILD_SESSION=1 (and an orchestrator's APEX_ORCH_ENV); either one
    // decides roleOf, so a worker container read the orchestrator cases as "worker" (subtests 4 and 8).
    CLAUDE_CODE_CHILD_SESSION: "", APEX_ORCH_ENV: "",
  };
  return { dir, env, log, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "") };
}

/** A hook's OUTPUT (behaviour, not source text) shows `re`. */
const sees = (text, re, msg) => assert.equal(re.test(text), true, msg || `expected ${re} in:\n${text}`);
const hook = (name, { env, input = "{}", args = [] }) => {
  const r = spawnSync(process.execPath, [path.join(HOOKS, name), ...args], { input, encoding: "utf8", env, timeout: 90000 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

const transcript = (dir, brief) => {
  const p = path.join(dir, "t.jsonl");
  fs.writeFileSync(p, JSON.stringify({ type: "user", message: { content: brief } }) + "\n");
  return p;
};

test("session-ctx: role, brief, session id and Hand-off parsing", () => {
  assert.equal(roleOf({ APEX_ROLE: "orchestrator" }, ""), "orchestrator");
  assert.equal(roleOf({}, "TASK pr-sentinel for the orchestrator"), "sentinel");
  // A worker brief that only names the sentinel (this PR's own brief did) stays a worker: anchored match.
  assert.equal(roleOf({}, "TASK compact-in-place-hook\nAPEX_ROLE=orchestrator or an apex:task-pr-sentinel session"), "worker");
  assert.equal(roleOf({}, "ISSUE 123"), "worker");
  // The guards' predicate (github_rules.py is_orchestrator, session-start.sh `orch=`), not APEX_ROLE alone: a child
  // that inherited the role is not the orchestrator unless APEX_ORCH_ENV has the env_ shape; the case is exact; a key
  // planted in a settings `env`, or an unreadable settings file, is "no" (#5819).
  const home = mkTmpDir("role-home-"), proj = mkTmpDir("role-proj-");
  const orch = { APEX_ROLE: "orchestrator", HOME: home, CLAUDE_PROJECT_DIR: proj };
  assert.equal(isOrchestrator(orch), true);
  assert.equal(roleOf({ ...orch, CLAUDE_CODE_CHILD_SESSION: "1" }, ""), "worker", "an inherited role in a child");
  assert.equal(roleOf({ ...orch, CLAUDE_CODE_CHILD_SESSION: "1" }, "TASK pr-sentinel"), "sentinel");
  assert.equal(isOrchestrator({ ...orch, CLAUDE_CODE_CHILD_SESSION: "1", APEX_ORCH_ENV: "env_01AbCdEfGh" }), true);
  assert.equal(isOrchestrator({ ...orch, CLAUDE_CODE_CHILD_SESSION: "1", APEX_ORCH_ENV: "env_x" }), false);
  assert.equal(isOrchestrator({ ...orch, APEX_ROLE: "Orchestrator" }), false, "exact case, as the twins");
  fs.mkdirSync(path.join(proj, ".claude"));
  fs.writeFileSync(path.join(proj, ".claude", "settings.local.json"), JSON.stringify({ env: { APEX_ORCH_ENV: "env_01AbCdEfGh" } }));
  assert.equal(isOrchestrator(orch), false, "a planted key");
  fs.writeFileSync(path.join(proj, ".claude", "settings.local.json"), "{not json");
  assert.equal(isOrchestrator(orch), false, "unreadable settings");
  fs.rmSync(path.join(proj, ".claude", "settings.local.json"));
  fs.mkdirSync(path.join(home, ".claude"));
  fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ env: { APEX_ROLE: "orchestrator" } }));
  assert.equal(isOrchestrator(orch), false, "a key planted in user settings");
  const head = [JSON.stringify({ type: "user", isMeta: true, message: { content: "meta" } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "text", text: "TASK pr-sentinel" }] } })].join("\n");
  assert.equal(firstUserText(head), "TASK pr-sentinel");
  assert.equal(sessionId({ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01Ab" }, {}), "session_01Ab");
  assert.equal(sessionId({}, { session_id: "uuid-1" }), "uuid-1");
  const h = handoffOf(BODY.replace(/\n/g, "\r\n"));
  sees(h.fence, /^head: abcdef1/);
  assert.equal(h.owner, `cloud:${SESSION} until 2026-12-04T12:00:00Z`);
  assert.equal(h.now, "- [ ] **now:** wire the hook");
});

test("compact-resume, worker: prints the branch, the PR, the now line and the handoff fence", () => {
  const f = fixture({ pulls: [{ number: 42, head: { sha: "abcdef1234567" }, title: "My PR", body: BODY }] });
  const out = hook("compact-resume.mjs", { env: f.env, input: JSON.stringify({ source: "compact" }) });
  sees(out, /role: worker/);
  sees(out, /branch: claude\/x/);
  sees(out, /PR: #42 head abcdef12 — My PR/);
  sees(out, /plan: - \[ \] \*\*now:\*\* wire the hook/);
  sees(out, /```handoff\nhead: abcdef1\nowner: cloud:session_01TestWorker/);
  sees(f.calls(), /pulls\?state=open&head=brycejmurrin:claude\/x/);
});

test("compact-resume, worker with no PR says so and keeps the summary as its record (#13794)", () => {
  const f = fixture();
  const out = hook("compact-resume.mjs", { env: f.env });
  sees(out, /PR: none open for this branch/);
  // No PR means no GitHub state to resume from: never tell the session to distrust its only record.
  sees(out, /^(?![\s\S]*not the summary)/, "no 'not the summary' order with no PR");
  sees(out, /no PR: trust the summary's Plan and ledger/);
  sees(render({ role: "worker", branch: "b", pr: { number: 1, head: "a", fence: "" } }), /resume from GitHub state, not the summary/);
});

test("compact-resume, orchestrator and sentinel: runs orch-restore and prints the state summary", () => {
  const f = fixture();
  const orch = path.join(f.dir, "scratch", "orch");
  fs.mkdirSync(orch, { recursive: true });
  fs.writeFileSync(path.join(orch, "state.json"), JSON.stringify({ orchestrator: "session_01Orch", needs: [] }));
  const a = hook("compact-resume.mjs", { env: { ...f.env, APEX_ROLE: "orchestrator" } });
  sees(a, /role: orchestrator/);
  sees(a, /= orch-restore|orch-restore failed/, "the restore line is printed");
  sees(a, /orchestrator block: session session_01Orch/);
  sees(f.calls(), /repos\/brycejmurrin\/f1-game\/issues\/1780\/comments/, "orch-restore read the Board through gh");
  const t = transcript(f.dir, "TASK pr-sentinel — watch the open PRs");
  sees(hook("compact-resume.mjs", { env: f.env, input: JSON.stringify({ transcript_path: t }) }), /role: sentinel/);
});

test("render and orchLines are pure and name what is missing", () => {
  sees(orchLines(null, "").join("\n"), /state\.json unreadable/);
  const lines = orchLines({ orchestrator: "s1", routines: [{ id: "trig_a", what: "FULL", when: ":19" }], needs: [{ what: "x", decision: "y" }] });
  assert.equal(lines.filter((l) => l === "routines: trig_a (FULL :19)").length, 1);
  sees(lines.join("\n"), /needs Bryce: 1\n {2}- x — y/);
  sees(render({ role: "worker", branch: "b", pr: { number: 1, head: "a", fence: "" } }), /Hand-off block: none/);
});

test("session-report: StopFailure posts ONE DEAD line on the PR, once per cause", () => {
  const f = fixture({ pulls: [{ number: 42, head: { sha: "abcdef1234567" }, title: "t", body: BODY }] });
  const input = JSON.stringify({ hook_event_name: "StopFailure", error: "rate_limit", session_id: "x" });
  assert.equal(hook("session-report.mjs", { env: f.env, input }).trim(), `DEAD ${SESSION} #42 abcdef1 stop-failure:rate_limit`);
  const calls = f.calls();
  sees(calls, /-X POST repos\/brycejmurrin\/f1-game\/issues\/42\/comments -F body=@-/);
  sees(calls, /STDIN `DEAD session_01TestWorker #42 abcdef1 stop-failure:rate_limit`/);
  sees(calls, /Generated by \[Claude Code\]/);
  hook("session-report.mjs", { env: f.env, input });
  assert.equal((f.calls().match(/-X POST/g) || []).length, 1, "the same cause is posted once");
});

test("session-report: SessionEnd reports a lease holder, never a user exit or a released owner", () => {
  const pr = { number: 7, head: { sha: "1234567890" }, title: "t", body: BODY };
  const f = fixture({ pulls: [pr] });
  const end = (reason) => hook("session-report.mjs", { env: f.env, input: JSON.stringify({ hook_event_name: "SessionEnd", reason }) }).trim();
  assert.equal(end("prompt_input_exit"), "");
  assert.equal(end("other"), `DEAD ${SESSION} #7 1234567 session-end:other`);
  const g = fixture({ pulls: [{ ...pr, body: BODY.replace(`owner: cloud:${SESSION}`, `owner: released cloud:${SESSION}`) }] });
  assert.equal(hook("session-report.mjs", { env: g.env, input: JSON.stringify({ hook_event_name: "SessionEnd", reason: "other" }) }).trim(), "");
  assert.doesNotMatch(g.calls(), /-X POST/);
});

test("session-report: --cap posts a CAP line; an orchestrator with no PR posts on #1780", () => {
  const f = fixture();
  assert.equal(hook("session-report.mjs", { env: f.env, args: ["--cap", "soft 312k/300k"] }).trim(), `CAP ${SESSION} - ${gitIn(f.dir)("rev-parse", "--short=7", "HEAD")} soft 312k/300k`);
  assert.doesNotMatch(f.calls(), /-X POST/, "a worker with no PR has nowhere to post");
  hook("session-report.mjs", { env: { ...f.env, APEX_ROLE: "orchestrator" }, args: ["--cap", "soft 400k/300k"] });
  sees(f.calls(), /issues\/1780\/comments/);
  assert.equal(hook("session-report.mjs", { env: { ...f.env, APEX_SESSION_REPORT: "off" }, args: ["--cap", "x"] }), "");
});

test("session-report pure parts", () => {
  assert.equal(causeOf({ hook_event_name: "StopFailure", error: "server_error", error_details: "overloaded\nretry" }), "stop-failure:server_error overloaded retry");
  assert.equal(lineOf({ kind: "CAP", session: "s", cause: "c" }), "CAP s - - c");
  assert.equal(endWorthReporting({ reason: "other", role: "sentinel", pr: null, session: "s" }), true);
  assert.equal(endWorthReporting({ reason: "other", role: "worker", pr: null, session: "s" }), false);
  assert.equal(endWorthReporting({ reason: "other", role: "worker", pr: { owner: "landing cloud:s until x" }, session: "s" }), false);
});

test("settings.json wires the compact SessionStart hook, StopFailure and SessionEnd", () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8")).hooks;
  const cmds = (event, matcher) => (hooks[event] || []).filter((g) => matcher === undefined || g.matcher === matcher).flatMap((g) => g.hooks.map((h) => h.command));
  const wired = (event, matcher, script) => cmds(event, matcher).filter((c) => c.endsWith(`/.claude/hooks/${script}"`)).length;
  assert.equal(wired("SessionStart", "compact", "compact-resume.mjs"), 1);
  assert.equal(wired("StopFailure", undefined, "session-report.mjs"), 1);
  assert.equal(wired("SessionEnd", undefined, "session-report.mjs"), 1);
  assert.match(fs.readFileSync(path.join(HOOKS, "context-cap.py"), "utf8"), /if level == "soft":\n\s+report_cap\(/, "context-cap reports its soft level");
});

test("settings.json env sets the compaction window the pilot measures (Bryce 2026-12-04, repo route; 400k: #13836)", () => {
  const env = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8")).env || {};
  // 300k → 400k at 75% (threshold ~285k): Bryce "Apply it" 2026-12-19 ~03:16Z, #13836 / #13843.
  assert.equal(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, "400000", "docs/notes/COMPACT-IN-PLACE-PILOT-2026-12-04.md; #13836");
  assert.equal(env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE, "75", "the compaction percentage stays 75");
  assert.equal(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "0", "the existing env key is kept");
});

// #13314: a subagent inherits APEX_ROLE=orchestrator, so its compactions printed "rotate now" and inflated the
// orchestrator's counter (14 against 6 on 2026-12-17). The two payload shapes: the documented agent_id, and the
// transcript layout seen on CLI 2.1.352 (<session>/subagents/agent-<id>.jsonl).
const SUB_PAYLOADS = [
  { source: "compact", session_id: "uuid-parent", agent_id: "a9af2d887b9bcb3d5", agent_type: "Explore",
    transcript_path: "/root/.claude/projects/-home-user-f1-game/uuid-parent.jsonl" },
  { source: "compact", session_id: "uuid-parent",
    transcript_path: "/root/.claude/projects/-home-user-f1-game/uuid-parent/subagents/agent-a9af2d887b9bcb3d5.jsonl" },
];

test("session-ctx isSubagent: agent_id, else a subagents/ transcript; the parent's own payload is not one", () => {
  for (const p of SUB_PAYLOADS) assert.equal(isSubagent(p), true, JSON.stringify(p));
  assert.equal(isSubagent({ source: "compact", agent_id: "  " }), false, "a blank agent_id");
  assert.equal(isSubagent({ source: "compact", transcript_path: "/p/uuid-parent.jsonl" }), false);
  assert.equal(isSubagent(null), false);
});

/** A fixture whose orchestrator state.json sits one compaction below ROTATE_AT for this session. */
function orchFixture() {
  const f = fixture();
  const dir = path.join(f.dir, "scratch", "orch");
  fs.mkdirSync(dir, { recursive: true });
  const state = path.join(dir, "state.json");
  fs.writeFileSync(state, JSON.stringify({ orchestrator: SESSION, needs: [], compactions: { session: SESSION, count: ROTATE_AT - 1 } }));
  return { ...f, state, env: { ...f.env, APEX_ROLE: "orchestrator" } };
}

test("compact-resume, subagent under an orchestrator: one line, no orch-restore, the counter unchanged", () => {
  for (const p of SUB_PAYLOADS) {
    const f = orchFixture();
    const before = fs.readFileSync(f.state, "utf8");
    const out = hook("compact-resume.mjs", { env: f.env, input: JSON.stringify(p) });
    assert.equal(out, SUBAGENT_LINE + "\n");
    assert.equal(/ROTATE|hand-off comment|role: orchestrator/.test(out), false, out);
    assert.equal(fs.readFileSync(f.state, "utf8"), before, "state.json untouched: the count stays the orchestrator's own");
    assert.equal(f.calls(), "", "no gh read (no orch-restore run)");
  }
});

test("compact-resume, the orchestrator's own compaction at the threshold still prints ROTATE and counts it", () => {
  const f = orchFixture();
  const out = hook("compact-resume.mjs", { env: f.env, input: JSON.stringify({ source: "compact", transcript_path: "/p/uuid.jsonl" }) });
  sees(out, /role: orchestrator/);
  sees(out, new RegExp(`= orch-restore ROTATE — compaction ${ROTATE_AT} in place for ${SESSION}`));
  assert.deepEqual(JSON.parse(fs.readFileSync(f.state, "utf8")).compactions, { session: SESSION, count: ROTATE_AT });
});

test("session-start.sh, a subagent's compaction: one line, no setup dump; the session's own compaction keeps it", () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.dir, "package.json"), "{}\n");
  const start = (input) => {
    const r = spawnSync("bash", [path.join(HOOKS, "session-start.sh")], { input, encoding: "utf8", timeout: 60000,
      env: { ...f.env, APEX_SESSION_START_DRY: "1", APEX_SKIP_SESSION_INSTALL: "" } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  for (const p of SUB_PAYLOADS) {
    assert.equal(start(JSON.stringify(p)), "apex26 session-start: subagent compaction; setup skipped (the parent session owns it)\n");
  }
  const own = start(JSON.stringify({ source: "compact", transcript_path: "/p/uuid.jsonl" }));
  sees(own, /loadavg /); sees(own, /orchestrator: /);
  // A subagent payload on a non-compact source (none is expected) and unparsable stdin keep the full line.
  sees(start(JSON.stringify({ ...SUB_PAYLOADS[0], source: "startup" })), /loadavg /);
  sees(start("{not json"), /loadavg /);
});

// #13441 (D-#13441): a worker whose brief reads `STOP AT: compaction <N>` has its compactions counted under
// scratch/compact-stop/ and gets the STOP line at the Nth. FAILS until the GUARD-PATCH on the #13441 PR lands (D-084);
// the import is dynamic so the rest of this file stays green before then.
test("#13441: compact-resume counts a worker's compactions and prints the STOP line at the brief's Nth", async () => {
  const { compactStopOf, stopLine } = await import("../../.claude/hooks/compact-resume.mjs");
  assert.equal(compactStopOf("ISSUE 1\nSTOP AT: compaction 2 (fallback start+100k)"), 2);
  assert.equal(compactStopOf("ISSUE 1\nSTOP AT: start+100k"), null, "the start+<N>k form is context-cap's, not counted");
  assert.equal(compactStopOf("ISSUE 1\nSTOP AT: 270k\nSTOP AT: compaction 2"), null, "the first STOP AT is this session's");
  assert.equal(stopLine(1, 2), null);
  sees(stopLine(2, 2, { number: 42 }), /^STOP AT: compaction 2 of 2 \(D-#13441\): stop now.*gh-body\.mjs --pr 42 --set "next: <step>".*needs-owner to #42.*brief\.mjs send orchestrator/);
  const f = fixture({ pulls: [{ number: 42, head: { sha: "abcdef1234567" }, title: "My PR", body: BODY }] });
  const t = transcript(f.dir, "ISSUE 1\nROLE: worker\nSTOP AT: compaction 2 (fallback start+100k)\n");
  const input = JSON.stringify({ source: "compact", transcript_path: t, session_id: "s-compact" });
  const env = { ...f.env, CLAUDE_CODE_REMOTE_SESSION_ID: "" };
  const one = hook("compact-resume.mjs", { env, input });
  sees(one, /compaction 1 of 2: carry on/);
  assert.equal(/STOP AT: compaction/.test(one), false, "no STOP at the first");
  sees(hook("compact-resume.mjs", { env, input }), /STOP AT: compaction 2 of 2 \(D-#13441\): stop now/);
  assert.equal(fs.readFileSync(path.join(f.dir, "scratch", "compact-stop", "s-compact"), "utf8").trim(), "2");
  const plain = transcript(f.dir, "ISSUE 1\nROLE: worker\nSTOP AT: start+100k\n");
  assert.equal(/compaction \d+ of/.test(hook("compact-resume.mjs", { env, input: JSON.stringify({ transcript_path: plain, session_id: "s-plain" }) })), false, "a start+<N>k brief is not counted");
});
