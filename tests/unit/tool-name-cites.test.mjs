// Every tool an agent surface cites must exist (#13318, plan #13309 D2). A skill, card or rule that names a retired
// tool (`mcp__apex-lsp__lsp_definition` after the #12228 router listing) sends the reader to a ToolSearch that loads
// nothing. This test collects every `mcp__<server>__<tool>` cite and every agent card `tools:` entry from the agent
// surfaces and checks each against the names the in-repo MCP servers list (tools/mcp) plus a pinned list of
// platform tools. A new platform tool joins PLATFORM below; a renamed in-repo tool needs no edit here. ~1 s.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LISTED_TOOLS as LSP_LISTED } from "../../tools/mcp/lsp-mcp.mjs";
import { LISTED_TOOLS as DEBUGGER_LISTED } from "../../tools/mcp/js-debugger-mcp.mjs";
import { handleRpc } from "../../tools/mcp/apex-tools-mcp.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

// The output-level gateway (tools/mcp/output-level-mcp.mjs) wraps every .mcp.json server and adds these.
const GATEWAY = ["output_read"];
const BROWSER_GATEWAY = ["release_browser", "tool_call"];

// Servers whose code is not in this repo: their names, pinned (checked 2026-12-17 against a live session's listing).
const PINNED_SERVERS = {
  "chrome-devtools": ["click", "close_heapsnapshot", "close_page", "compare_heapsnapshots", "emulate", "evaluate_script",
    "get_console_message", "get_heapsnapshot_class_nodes", "get_heapsnapshot_duplicate_strings",
    "get_heapsnapshot_retaining_paths", "get_heapsnapshot_summary", "get_network_request", "lighthouse_audit",
    "list_console_messages", "list_network_requests", "list_pages", "navigate_page", "new_page",
    "performance_analyze_insight", "performance_start_trace", "performance_stop_trace", "press_key", "select_page",
    "take_heapsnapshot", "take_screenshot", "take_snapshot", "wait_for", ...GATEWAY, ...BROWSER_GATEWAY],
  "playwright-official": ["browser_close", "browser_drag", "browser_evaluate", "browser_find", "browser_navigate",
    "browser_network_request", "browser_resize", "browser_run_code_unsafe", "browser_snapshot", "browser_tabs",
    "browser_take_screenshot", ...GATEWAY, ...BROWSER_GATEWAY],
  "claude-code-remote": ["add_repo", "archive_session", "confirm_repository_trust", "create_environment",
    "create_session", "create_trigger", "delete_trigger", "fire_trigger", "get_environment", "get_event", "get_session",
    "get_trigger", "interrupt_session", "list_computer_folders", "list_environments", "list_events", "list_repos",
    "list_sessions", "list_triggers", "read_documentation", "register_repo_root", "request_computer_folder",
    "request_credential", "send_later", "send_message", "set_session_tags", "set_session_title",
    "subscribe_pr_activity", "switch_environment", "unarchive_session", "unsubscribe_pr_activity", "unwatch_url",
    "update_environment", "update_trigger", "watch_url"],
};

// Claude Code's built-in tools a card's `tools:` line may name. `LSP` and `TodoWrite` are not tools here (#13318).
const PLATFORM = new Set(["Agent", "Artifact", "ArtifactComments", "ArtifactData", "Bash", "Edit", "EnterWorktree",
  "ExitWorktree", "Glob", "Grep", "Monitor", "NotebookEdit", "Read", "SendMessage", "Skill", "TaskCreate", "TaskGet",
  "TaskList", "TaskStop", "TaskUpdate", "ToolSearch", "WebFetch", "WebSearch", "Write"]);

async function registered() {
  const listed = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  const apexTools = (listed.result || listed).tools.map((t) => t.name);
  return new Map([
    ["apex-lsp", new Set([...LSP_LISTED.map((t) => t.name), ...GATEWAY])],
    ["js-debugger", new Set([...DEBUGGER_LISTED.map((t) => t.name), ...GATEWAY])],
    ["apex-tools", new Set([...apexTools, ...GATEWAY])],
    ...Object.entries(PINNED_SERVERS).map(([server, names]) => [server, new Set(names)]),
  ]);
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? walk(p) : e.isFile() ? [p] : [];
});
const files = (dir, ext) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith(ext)).map((f) => path.join(ROOT, dir, f));

/** Every agent-surface text file the cites are collected from. */
export function surfaceFiles() {
  return [
    ...walk(path.join(ROOT, ".claude/skills")).filter((f) => /\.(md|mjs|js|json|toml|txt|ya?ml)$/.test(f)),
    ...files(".claude/agents", ".md"),
    ...files(".claude/rules", ".md"),
    ...files(".codex/agents", ".toml"),
    ...files(".cursor/rules", ".mdc"),
  ];
}

const CITE = /mcp__([A-Za-z0-9-]+)__([A-Za-z0-9_*]+)/g;

/** `{file, line, server, tool}` for every `mcp__<server>__<tool>` in a text. */
export function mcpCites(text, file = "") {
  const out = [];
  text.split("\n").forEach((l, i) => { for (const m of l.matchAll(CITE)) out.push({ file, line: i + 1, server: m[1], tool: m[2] }); });
  return out;
}

/** The comma-separated `tools:` entries of a card's YAML frontmatter. */
export function cardTools(text) {
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  const line = fm && fm[1].match(/^tools:[ \t]*(.*)$/m);
  return line ? line[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
}

/** True when `tool` (or a trailing `*` wildcard) names something `names` lists. */
const known = (names, tool) => tool.endsWith("*") ? [...names].some((n) => n.startsWith(tool.slice(0, -1))) : names.has(tool);

test("mcpCites and cardTools read the forms the surfaces use", () => {
  assert.deepEqual(mcpCites("load `select:mcp__apex-lsp__lsp,mcp__apex-lsp__lsp_diagnostics` first", "f"),
    [{ file: "f", line: 1, server: "apex-lsp", tool: "lsp" }, { file: "f", line: 1, server: "apex-lsp", tool: "lsp_diagnostics" }]);
  assert.deepEqual(mcpCites("a `mcp__<server>__<tool>` placeholder"), []);
  assert.deepEqual(cardTools("---\nname: x\ntools: Read, Bash, mcp__apex-lsp__*\n---\nbody tools: Nope"), ["Read", "Bash", "mcp__apex-lsp__*"]);
  assert.deepEqual(cardTools("no frontmatter\ntools: Read"), []);
});

test("the in-repo servers list what this test reads", async () => {
  const reg = await registered();
  assert.deepEqual([...reg.get("apex-lsp")].sort(), ["lsp", "lsp_diagnostics", "output_read"]);
  assert.ok(reg.get("apex-tools").has("apex_verify"), "apex-tools listing read");
  assert.ok(reg.get("js-debugger").has("debugger_attach"), "js-debugger listing read");
});

test("every cited MCP tool and card tools: entry exists (no dead names)", async () => {
  const reg = await registered();
  const dead = [];
  for (const file of surfaceFiles()) {
    const text = fs.readFileSync(file, "utf8"), rel = path.relative(ROOT, file);
    for (const c of mcpCites(text, rel)) {
      const names = reg.get(c.server);
      if (!names) dead.push(`${rel}:${c.line} mcp__${c.server}__${c.tool} — unknown server ${c.server}`);
      else if (!known(names, c.tool)) dead.push(`${rel}:${c.line} mcp__${c.server}__${c.tool} — ${c.server} lists no ${c.tool}`);
    }
    if (rel.startsWith(".claude/agents/")) for (const t of cardTools(text)) {
      if (t.startsWith("mcp__")) continue; // checked as a cite above
      if (!PLATFORM.has(t)) dead.push(`${rel} tools: ${t} — not a platform tool (PLATFORM in this test)`);
    }
  }
  assert.deepEqual(dead, [], `dead tool names:\n${dead.join("\n")}`);
});
