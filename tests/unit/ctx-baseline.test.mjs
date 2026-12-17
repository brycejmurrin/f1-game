// ctx-baseline.mjs (#13310 Step 0): a transcript's first-turn context split into its parts, per role.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { baseline, roleOf, serverOf, textLen, table, render, readJsonl } from "../../tools/ci/ctx-baseline.mjs";
import { ROOT } from "../helpers/root.mjs";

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctxb-"));
  try {
    const f = path.join(dir, "s.jsonl"), empty = path.join(dir, "e.jsonl");
    fs.writeFileSync(f, fixture().map((l) => JSON.stringify(l)).join("\n") + "\nnot json\n");
    fs.writeFileSync(empty, JSON.stringify({ type: "user", message: { content: "hi" } }) + "\n");
    assert.equal(readJsonl(f).length, fixture().length, "a bad line is skipped");
    const run = (...a) => spawnSync(process.execPath, [path.join(ROOT, "tools/ci/ctx-baseline.mjs"), ...a], { encoding: "utf8" });
    const ok = run(f, "--role", "shepherd");
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout.split(" (")[0], "= ctx-baseline shepherd s.jsonl first turn 1.0k");
    assert.equal(JSON.parse(run(f, "--json").stdout)[0].total, 1000);
    assert.equal(run().status, 2);
    assert.equal(run(f, "--bogus").status, 2);
    assert.equal(run(empty).status, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
