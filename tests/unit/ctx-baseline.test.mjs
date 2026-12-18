// ctx-baseline.mjs (#13310 Step 0): a transcript's first-turn context split into its parts, per role.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { baseline, roleOf, serverOf, textLen, table, render, readJsonl, firstTurnPeak, percentile, capKey, workBudgetK, suggestStopAt } from "../../tools/ci/ctx-baseline.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const att = (attachment) => ({ type: "attachment", isSidechain: false, attachment });
/** A fixture transcript in the local Claude Code shape: hook, brief, listings, snapshots, then the first usage. */
function fixture({ brief = "ISSUE 1\nROLE: worker\nSTOP AT: start+100k", usage = { input_tokens: 2, cache_read_input_tokens: 600, cache_creation_input_tokens: 398 }, toolsLate = true } = {}) {
  const tools = [
    { name: "Bash", description: "x".repeat(800), schema: {} },
    { name: "mcp__claude-code-remote__send_message", description: "y".repeat(600), schema: {} },
    { name: "mcp__apex-tools__apex_eval", description: "z".repeat(999), defer_loading: true },
  ];
  const lines = [
    att({ type: "hook_success", hookEvent: "SessionStart", content: "s".repeat(100) }),
    { type: "user", isSidechain: false, message: { role: "user", content: brief } },
    att({ type: "deferred_tools_delta", addedNames: ["mcp__apex-tools__apex_eval", "WebFetch"] }),
    att({ type: "mcp_instructions_delta", addedNames: ["apex-tools", "853a76da"], addedBlocks: ["## apex-tools\n" + "a".repeat(186), "## 853a76da\nTinyFish helps " + "t".repeat(85)] }),
    att({ type: "skill_listing", content: "k".repeat(300) }),
    att({ type: "agent_listing_delta", addedLines: ["g".repeat(200)] }),
    att({ type: "instructions", files: [{ path: "CLAUDE.md", content: "c".repeat(400) }] }),
    att({ type: "prompt_snapshot", systemPrompt: ["p".repeat(500)] }),
  ];
  const turn = { type: "assistant", isSidechain: false, message: { id: "m1", usage } };
  const snap = att({ type: "prompt_snapshot", systemPrompt: ["p".repeat(500)], tools });
  return toolsLate ? [...lines, turn, snap] : [...lines, snap, turn];
}

test("textLen counts string leaves only; serverOf names the MCP server or builtin", () => {
  assert.equal(textLen({ a: "abc", b: ["de", { c: "f" }], n: 12 }), 8);
  assert.equal(serverOf("mcp__claude-code-remote__send_message"), "claude-code-remote");
  assert.equal(serverOf("mcp__853a76da-4e9c__search"), "853a76da-4e9c");
  assert.equal(serverOf("Bash"), "builtin");
});

test("roleOf reads the brief's ROLE line, else a fleet word, else bryce for no brief", () => {
  assert.equal(roleOf("ISSUE 3\nROLE: worker\n"), "worker");
  assert.equal(roleOf("TASK x\nROLE: pr-sentinel\n"), "pr-sentinel");
  assert.equal(roleOf("you are the orchestrator"), "orchestrator");
  assert.equal(roleOf(""), "bryce");
});

test("baseline: the rows add up to the measured first turn; tool schemas by server, deferred tools only as listing", () => {
  for (const toolsLate of [true, false]) {
    const b = baseline(fixture({ toolsLate }));
    assert.equal(b.total, 1000, "input + cache read + cache write");
    assert.equal(b.role, "worker");
    const by = Object.fromEntries(b.rows.map((r) => [r.part, r]));
    assert.ok(by["tool schemas: builtin"] && by["tool schemas: claude-code-remote"], "loaded tools by server, snapshot after the turn included");
    assert.equal(by["tool schemas: apex-tools"], undefined, "a deferred tool sends no schema");
    assert.ok(by["deferred listing: apex-tools"] && by["deferred listing: builtin"]);
    assert.ok(by["mcp instructions: tinyfish"], "a connector uuid is named from its instructions");
    for (const p of ["system prompt", "skills listing", "agent-type listing", "CLAUDE.md + AGENTS.md + memory", "SessionStart hook output", "brief (first user message)"]) assert.ok(by[p], p);
    const sum = b.rows.reduce((n, r) => n + r.tokens, 0);
    assert.ok(Math.abs(sum - b.total) <= b.rows.length, `rows sum ${sum} ≈ total ${b.total}`);
    assert.ok(b.rows[0].tokens >= b.rows[b.rows.length - 1].tokens, "largest first");
  }
});

test("baseline: no main-thread usage is null; a sidechain turn is not the session's", () => {
  const lines = fixture().filter((e) => e.type !== "assistant");
  assert.equal(baseline(lines), null);
  assert.equal(baseline([...lines, { type: "assistant", isSidechain: true, message: { usage: { input_tokens: 5 } } }]), null);
});

test("table and render: one column per transcript, groups with their members", () => {
  const a = baseline(fixture()), s = baseline(fixture({ brief: "TASK sentinel\nROLE: pr-sentinel" }));
  const rows = table([a, s]).split("\n");
  assert.equal(rows[0], "| component | worker | pr-sentinel |");
  assert.equal(rows[2], "| **first turn (measured)** | **1.0k** | **1.0k** |");
  assert.notEqual(rows.findIndex((r) => r.startsWith("| tool schemas (all) |")), -1);
  assert.notEqual(rows.findIndex((r) => r.startsWith("| · claude-code-remote |")), -1);
  assert.equal(render(a, "x.jsonl").split("\n")[0], "= ctx-baseline worker x.jsonl first turn 1.0k (cache read 0.6k; " + a.ratio + " chars/token)");
});

test("CLI: a jsonl file prints the breakdown; no file is a usage error; no first turn exits 1", () => {
  const dir = mkTmpDir("ctxb-");
  try {
    const f = path.join(dir, "s.jsonl"), empty = path.join(dir, "e.jsonl");
    fs.writeFileSync(f, fixture().map((l) => JSON.stringify(l)).join("\n") + "\nnot json\n");
    fs.writeFileSync(empty, JSON.stringify({ type: "user", message: { content: "hi" } }) + "\n");
    assert.equal(readJsonl(f).length, fixture().length, "a bad line is skipped");
    const run = (...a) => nodeRun("tools/ci/ctx-baseline.mjs", a);
    const ok = run(f, "--role", "shepherd");
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout.split(" (")[0], "= ctx-baseline shepherd s.jsonl first turn 1.0k");
    assert.equal(JSON.parse(run(f, "--json").stdout)[0].total, 1000);
    assert.equal(run().status, 2);
    assert.equal(run(f, "--bogus").status, 2);
    assert.equal(run(empty).status, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #13527: a STOP AT sized from measured boots, so a role's cap never sits under its own boot + handover (rotate loop).
const FIX = "tests/data/ctx-baseline";
/** A frozen fleet-roles.json `context` block: the live file moves. */
const ROLES_CTX = { autocompactK: 224, marginK: 20, firstTurnK: { worker: 100, sentinel: 100 }, caps: { worker: "start+100k", sentinel: "270k", orchestrator: null } };
/** Run the CLI against ROLES_CTX written to a temp roles file. */
function suggestCli(...args) {
  const dir = mkTmpDir("ctxb-roles-");
  try {
    const roles = path.join(dir, "roles.json");
    fs.writeFileSync(roles, JSON.stringify({ context: ROLES_CTX }));
    return nodeRun("tools/ci/ctx-baseline.mjs", [...args, "--suggest-stop-at", "--roles-file", roles]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const fixtureBaseline = (name) => baseline(readJsonl(path.join(FIX, `${name}.jsonl`)));

test("firstTurn is the first turn's peak main-thread context: sidechains and turns after the next user message excluded", () => {
  const b = fixtureBaseline("worker-c");
  assert.equal(b.total, 98000, "first request");
  assert.equal(b.firstTurn, 112000, "peak before the next user turn, not the sidechain's 162k nor the later 172k");
  const lines = readJsonl(path.join(FIX, "worker-c.jsonl"));
  assert.equal(firstTurnPeak(lines, lines.findIndex((e) => e.type === "assistant"), 1), 112000);
  assert.equal(percentile([3, 1, 2], 90), 3);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
  assert.ok(Number.isNaN(percentile([], 90)));
  assert.equal(capKey("pr-sentinel", ROLES_CTX.caps), "sentinel");
  assert.equal(workBudgetK("orchestrator", ROLES_CTX), null, "a null cap has no budget without --work");
  assert.equal(workBudgetK("orchestrator", ROLES_CTX, 60).workK, 60);
});

test("suggest-stop-at: 3 worker boots → at least p90 first turn × 1.3 + the role's work budget, as start+<N>k", () => {
  const list = ["worker-a", "worker-b", "worker-c"].map(fixtureBaseline);
  assert.ok(list.length >= 3 && list.every((b) => b.role === "worker"));
  const s = suggestStopAt(list, { role: "worker", ctx: ROLES_CTX });
  const p90K = percentile(list.map((b) => b.firstTurn), 90) / 1000;
  assert.equal(p90K, 112);
  assert.equal(s.workK, 100, "start+100k cap → 100k of work");
  assert.ok(s.stopK >= p90K * 1.3 + s.workK, `${s.stopK} >= ${p90K} × 1.3 + ${s.workK}`);
  assert.equal(s.stopAt, "start+134k", "the worker cap's form: 112k × 1.3 + 100k = 246k, less the 112k start");
  assert.ok(p90K + 134 >= p90K * 1.3 + s.workK, "start (the p90 boot) + N reaches the suggestion");
  assert.equal(s.overAutocompact, 204, "flags a suggestion past autocompact − margin");
  const run = suggestCli(...["a", "b", "c"].map((x) => path.join(FIX, `worker-${x}.jsonl`)), "--role", "worker");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.split("\n")[0], `= ctx-baseline suggest worker STOP AT: ${s.stopAt}`);
  const none = suggestCli(path.join(FIX, "worker-a.jsonl"), "--role", "orchestrator");
  assert.equal(none.status, 2, "no budget for a null cap: pass --work");
});

test("suggest-stop-at: a sentinel booting at ~140k gets an absolute cap above 140k (the #13527 rotate loop)", () => {
  const b = fixtureBaseline("sentinel-boot");
  assert.equal(b.role, "pr-sentinel");
  assert.equal(b.firstTurn, 140000, "boot + handover + subscribes, not the ~100k first request");
  const s = suggestStopAt([b], { ctx: ROLES_CTX });
  assert.equal(s.stopAt, "352k", "absolute like brief.mjs SENTINEL_STOP_AT: 140k × 1.3 + (270k cap − 100k firstTurnK)");
  assert.ok(s.stopK > 140, `${s.stopK}k > 140k`);
  assert.ok(s.stopK >= 140 * 1.3 + s.workK);
  const run = suggestCli(path.join(FIX, "sentinel-boot.jsonl"), "--json");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).stopAt, s.stopAt);
});
