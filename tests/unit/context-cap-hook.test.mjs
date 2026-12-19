/* context-cap-hook.test.mjs — .claude/hooks/context-cap.py: live context from the transcript's newest usage block,
 * caps from APEX_CTX_SOFT/HARD or the brief's STOP AT, an advisory once per level, and a spawn deny over the hard
 * cap on the Agent tool only (the create_session branch and its launch-page coupling went 2026-11-03, plan §4.7).
 *
 * Run: node --test tests/unit/context-cap-hook.test.mjs   (< 2 s)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
const HOOK = path.join(ROOT, ".claude/hooks/context-cap.py");

function transcript(dir, brief, ctxK) {
  const p = path.join(dir, "t.jsonl");
  const rows = [
    { type: "user", message: { content: brief } },
    { type: "assistant", message: { usage: { input_tokens: 1000, cache_read_input_tokens: ctxK * 1000 - 1000, cache_creation_input_tokens: 0 } } },
  ];
  fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  return p;
}

// The hook detaches session-report.mjs (cwd = the temp dir) on a soft crossing; it can still be writing
// artifacts/ there when the test cleans up (ENOTEMPTY). Tests turn it off (APEX_SESSION_REPORT) and the
// removal retries as a belt.
const rmDir = (d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });

const SOFT_TAIL = "Over the soft cap: finish the current unit, push, hand off (skill handoff).";

function run(dir, payload, env = {}) {
  const r = spawnSync("python3", [HOOK], {
    input: JSON.stringify(payload), encoding: "utf8",
    env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: dir, APEX_CTX_CAP: "", APEX_CTX_SOFT: "", APEX_CTX_HARD: "", APEX_CTX_COMPACT_K: "", CLAUDE_CODE_AUTO_COMPACT_WINDOW: "", APEX_SESSION_REPORT: "off", ...env },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test("no brief cap and no env cap: the hook says nothing", () => {
  const dir = mkTmpDir("ctxcap-");
  try {
    const t = transcript(dir, "You are a worker. Fix the HUD.", 400);
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: t, session_id: "s1" }), "");
  } finally { rmDir(dir); }
});

test("STOP AT sets the soft cap; the advisory fires once per level", () => {
  const dir = mkTmpDir("ctxcap-");
  try {
    const t = transcript(dir, "CONTINUE PR #1. STOP AT: 150k.", 170);
    const ev = { hook_event_name: "UserPromptSubmit", transcript_path: t, session_id: "s2" };
    const first = run(dir, ev);
    // the whole advisory, exactly: it names the handoff skill and nothing else (docs/WORKERS.md is retired)
    assert.equal(first, "context-cap: context 170k / cap 150k (brief STOP AT; hard 200k). " + SOFT_TAIL);
    assert.equal(run(dir, ev), "", "the soft advisory is once per session");
  } finally { rmDir(dir); }
});

test("over the hard cap an Agent spawn is denied; create_session is not this hook's business; APEX_CTX_CAP=off silences it", () => {
  const dir = mkTmpDir("ctxcap-");
  try {
    const t = transcript(dir, "STOP AT: 100k", 160);
    const spawn = (tool, prompt, env) => run(dir, { hook_event_name: "PreToolUse", transcript_path: t, session_id: "s3",
      tool_name: tool, tool_input: { prompt } }, env);
    const deny = JSON.parse(spawn("Agent", "hunt bugs"));
    assert.equal(deny.hookSpecificOutput.permissionDecision, "deny");
    assert.match(deny.hookSpecificOutput.permissionDecisionReason, /over the hard cap 150k/);
    assert.equal(spawn("mcp__claude-code-remote__create_session", "anything"), "", "create_session is unguarded (the launch gate is gone)");
    assert.equal(spawn("Bash", "x"), "", "other tools are not spawns");
    assert.equal(spawn("Agent", "x", { APEX_CTX_CAP: "off" }), "");
    assert.equal(spawn("Agent", "x", { APEX_CTX_SOFT: "300" }), "", "the env cap wins over STOP AT");
    const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8"));
    const g = settings.hooks.PreToolUse.find((x) => x.hooks.some((h) => h.command.includes("context-cap.py")));
    assert.equal(g.matcher, "Agent", "settings.json guards the Agent tool only");
    assert.equal(g.hooks[0].onFailure, "block");
  } finally { rmDir(dir); }
});

test("guard mode refuses malformed input while advisory mode stays silent", () => {
  for (const payload of ["not json", "[]", '{"tool_input":[]}', '{"tool_input":0}', '{"tool_input":""}']) {
    const go = (guard) => spawnSync("python3", [HOOK, ...(guard ? ["--guard"] : [])], { input: payload, encoding: "utf8",
      env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: ROOT, APEX_CTX_CAP: "" } });
    const guarded = go(true); assert.equal(guarded.status, 2, payload + " " + guarded.stderr); assert.match(guarded.stderr, /BLOCKED/);
    const advisory = go(false); assert.equal(advisory.status, 0, advisory.stderr); assert.equal(advisory.stdout, "");
  }
});

test("--guard fails closed on a missing transcript, advises on a first turn with no count, denies over the cap; the FIRST STOP AT is the cap", () => {
  const dir = mkTmpDir("ctxcap-");
  try {
    const g = (payload, env = {}) => {
      const r = spawnSync("python3", [HOOK, "--guard"], { input: JSON.stringify(payload), encoding: "utf8",
        env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: dir, APEX_CTX_CAP: "", APEX_CTX_SOFT: "", APEX_CTX_HARD: "", APEX_SESSION_REPORT: "off", ...env } });
      assert.equal(r.status, 0, r.stderr);
      if (!r.stdout.trim()) return "none";
      const o = JSON.parse(r.stdout).hookSpecificOutput;
      return o.permissionDecision || (o.additionalContext ? "advise" : "none");
    };
    const ev = (t) => ({ hook_event_name: "PreToolUse", tool_name: "Agent", transcript_path: t, session_id: "g", tool_input: { prompt: "x" } });
    assert.equal(g(ev(path.join(dir, "missing.jsonl")), { APEX_CTX_SOFT: "100" }), "deny", "env cap, no transcript");
    assert.equal(g(ev(path.join(dir, "missing.jsonl"))), "none", "no cap, no transcript: nothing to enforce");
    const zero = path.join(dir, "zero.jsonl");
    fs.writeFileSync(zero, [{ type: "user", message: { content: "STOP AT: 100k" } }, { type: "assistant", message: { usage: { input_tokens: 0 } } }]
      .map((r) => JSON.stringify(r)).join("\n") + "\n");
    assert.equal(g(ev(zero)), "advise", "a zero-usage newest entry is not a count: first turn, advisory (#6868)");
    const noAsst = path.join(dir, "noasst.jsonl");
    fs.writeFileSync(noAsst, JSON.stringify({ type: "user", message: { content: "STOP AT: 100k" } }) + "\n");
    assert.equal(g(ev(noAsst)), "advise", "STOP AT present, no assistant entry yet (first turn): allowed with an advisory (#6868)");
    const big = path.join(dir, "big.jsonl");
    fs.writeFileSync(big, JSON.stringify({ type: "user", message: { content: "STOP AT: 100k" } }) + "\n" + (JSON.stringify({ type: "user", message: { content: "x".repeat(1000) } }) + "\n").repeat(4300));
    assert.equal(g(ev(big)), "deny", "a transcript over the 4 MB tail with no count is not a first turn");
    const older = path.join(dir, "older.jsonl");
    fs.writeFileSync(older, [{ type: "user", message: { content: "STOP AT: 100k" } },
      { type: "assistant", message: { usage: { input_tokens: 10000 } } }, { type: "assistant", message: { usage: { input_tokens: 0 } } }]
      .map((r) => JSON.stringify(r)).join("\n") + "\n");
    assert.equal(g(ev(older)), "none", "the newest non-zero count is used: 10k under the cap");
    const first = transcript(dir, "STOP AT: 100k. (The last session was told STOP AT: 400k.)", 160);
    assert.equal(g(ev(first)), "deny", "160k is over the FIRST cap's hard 150k");
  } finally { rmDir(dir); }
});

test("STOP AT: start+<N>k is a budget above the first assistant entry's context (decision 4, 2026-11-11)", () => {
  const dir = mkTmpDir("ctxcap-");
  const at = (k) => ({ type: "assistant", message: { usage: { input_tokens: 1000, cache_read_input_tokens: k * 1000 - 1000 } } });
  const write = (rows) => { const p = path.join(dir, "t.jsonl"); fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + "\n"); return p; };
  try {
    const brief = { type: "user", message: { content: "ISSUE 1. STOP AT: start+250k." } };
    const under = write([brief, at(100), at(340)]);
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: under, session_id: "r1" }), "", "340k is under 100k + 250k");
    const over = write([brief, at(100), at(360)]);
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: over, session_id: "r2" }),
      "context-cap: context 360k / cap 350k (brief STOP AT start 100k+250k; hard 400k). " + SOFT_TAIL);
    const one = write([brief, at(260)]);
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: one, session_id: "r3" }), "", "a lone entry is the start: 260k is under 260k + 250k");
  } finally { rmDir(dir); }
});

test("#11897 m3: a start+<N>k cap clamps to 20k below autocompact on the configured window; an absolute cap does not", () => {
  const dir = mkTmpDir("ctxcap-");
  const at = (k) => ({ type: "assistant", message: { usage: { input_tokens: 1000, cache_read_input_tokens: k * 1000 - 1000 } } });
  const write = (rows) => { const p = path.join(dir, "t.jsonl"); fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + "\n"); return p; };
  const W = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "300000" };
  try {
    const brief = { type: "user", message: { content: "ISSUE 1. STOP AT: start+150k." } };
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: write([brief, at(108), at(203)]), session_id: "c1" }, W), "",
      "203k is under the clamped cap");
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: write([brief, at(108), at(205)]), session_id: "c2" }, W),
      "context-cap: context 205k / cap 204k (brief STOP AT start 108k+150k, clamped below autocompact; hard 254k). " + SOFT_TAIL,
      "300k window: autocompact near 224k, so start 108k + 150k = 258k clamps to 204k");
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: write([brief, at(20), at(175)]), session_id: "c3" }, W),
      "context-cap: context 175k / cap 170k (brief STOP AT start 20k+150k; hard 220k). " + SOFT_TAIL, "under the limit: no clamp");
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: write([brief, at(108), at(205)]), session_id: "c4" }, { APEX_CTX_COMPACT_K: "300" }),
      "", "APEX_CTX_COMPACT_K names the autocompact point: 280k limit, cap 258k");
    // #13310: the autocompact fraction and margin come from tests/data/fleet-roles.json `context` (the one home)
    fs.mkdirSync(path.join(dir, "tests", "data"), { recursive: true });
    fs.writeFileSync(path.join(dir, "tests", "data", "fleet-roles.json"), JSON.stringify({ context: { windowK: 300, autocompactK: 224, marginK: 30 } }));
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: write([brief, at(108), at(195)]), session_id: "c6" }, W),
      "context-cap: context 195k / cap 194k (brief STOP AT start 108k+150k, clamped below autocompact; hard 244k). " + SOFT_TAIL,
      "fleet-roles marginK 30: 224k - 30k = 194k");
    fs.writeFileSync(path.join(dir, "tests", "data", "fleet-roles.json"), "{ not json");
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: write([brief, at(108), at(203)]), session_id: "c7" }, W), "",
      "a malformed fleet-roles.json falls back to 224/300 and 20k: cap 204k");
    fs.rmSync(path.join(dir, "tests"), { recursive: true, force: true });
    const abs = { type: "user", message: { content: "ISSUE 1. STOP AT: 250k." } };
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: write([abs, at(108), at(230)]), session_id: "c5" }, W), "",
      "an absolute cap is the brief's own number, never clamped");
  } finally { rmDir(dir); }
});

test("past the hard cap the advisory repeats every +50k, once per step (#8021 m13a)", () => {
  const dir = mkTmpDir("ctxcap-");
  try {
    const HARD_TAIL = "Over the hard cap: push and hand off now; new Agent spawns are refused (skill handoff).";
    const at = (k) => {
      const t = transcript(dir, "CONTINUE PR #1. STOP AT: 150k.", k);
      return run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: t, session_id: "s-repeat" }, { APEX_SESSION_REPORT: "off" });
    };
    const line = (k) => `context-cap: context ${k}k / cap 150k (brief STOP AT; hard 200k). ` + HARD_TAIL;
    assert.equal(at(210), line(210), "the first hard crossing");
    assert.equal(at(220), "", "the same step stays quiet");
    assert.equal(at(249), "", "still under hard + 50k");
    assert.equal(at(250), line(250), "hard + 50k repeats it");
    assert.equal(at(260), "", "once per step");
    assert.equal(at(305), line(305), "hard + 100k repeats it again");
  } finally { rmDir(dir); }
});

// #13441 (D-#13441): `STOP AT: compaction <N>` is no context cap: the worker compacts in place and compact-resume.mjs
// stops it at its Nth compaction, so the hook neither advises nor refuses a spawn at start+100k. FAILS until the
// GUARD-PATCH on the #13441 PR lands (D-084).
test("#13441: STOP AT: compaction <N> passes through (no cap), even past the start+<N>k fallback", () => {
  const dir = mkTmpDir("ctxcap-");
  const at = (k) => ({ type: "assistant", message: { usage: { input_tokens: 1000, cache_read_input_tokens: k * 1000 - 1000 } } });
  const write = (rows) => { const p = path.join(dir, "t.jsonl"); fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + "\n"); return p; };
  try {
    const t = write([{ type: "user", message: { content: "ISSUE 1\nROLE: worker\nSTOP AT: compaction 2 (fallback start+100k)\n" } }, at(100), at(260)]);
    const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "300000" };
    assert.equal(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: t, session_id: "c1" }, env), "", "no advisory at 260k");
    assert.equal(run(dir, { hook_event_name: "PreToolUse", tool_name: "Agent", transcript_path: t, session_id: "c1" }, env), "", "no spawn deny");
    const old = write([{ type: "user", message: { content: "ISSUE 1\nROLE: worker\nSTOP AT: start+100k\n" } }, at(100), at(260)]);
    assert.match(run(dir, { hook_event_name: "UserPromptSubmit", transcript_path: old, session_id: "c2" }, env), /^context-cap: context 260k \/ cap 200k/, "the start+<N>k form still caps");
  } finally { rmDir(dir); }
});
