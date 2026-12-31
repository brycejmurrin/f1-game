#!/usr/bin/env node
/**
 * gen-mcp-configs.mjs — emit `.cursor/mcp.json`, `.codex/config.toml`'s `[mcp_servers.*]` block, and `.agents/mcp_config.json` from `.mcp.json`.
 * @doc Emit .cursor/mcp.json, .agents/mcp_config.json & .codex/config.toml from .mcp.json; --check.
 * @skill agent-config
 *
 * `.mcp.json` (Claude Code) is the one source (the harness divergence plan (PR #12025) §4 rank 6):
 * 21 of 27 MCP-config commits touched fewer than all three files, and the lockstep tests caught the miss only
 * after the fact. What differs per host is an option here, never a hand edit:
 *
 * - Cursor: `args[0]` (the output-level wrapper) is anchored at `${workspaceFolder}/`, because Cursor does not
 *   start the server in the project root. JSON holds no comment, so this file carries no marker: `--check` and
 *   the lockstep tests are what own it.
 * - Codex: `timeout` (ms) becomes `tool_timeout_sec`; `startup_timeout_sec` and a comment are per-server options
 *   (CODEX_OPTIONS). Only the text between `# GENERATED: mcp_servers` and `# /GENERATED` is rewritten; the
 *   hand-written header and any other table (e.g. `[features]`) outside the markers stay verbatim.
 * - Antigravity (`.agents/mcp_config.json`): drops `type: "stdio"` (inferred from `command`), forwards `env`,
 *   and converts `timeout` (ms) to `timeoutSeconds` (whole seconds).
 *
 *   node tools/gen/gen-mcp-configs.mjs            # write all three
 *   node tools/gen/gen-mcp-configs.mjs --check    # exit 1 on any drift
 */
import fs from "node:fs";
import path from "node:path";
import { argGate, emitAll, isMain, ROOT, spliceMarked } from "./gen-lib.mjs";

export const SRC = ".mcp.json";
export const CURSOR_OUT = ".cursor/mcp.json";
export const CODEX_OUT = ".codex/config.toml";
export const ANTIGRAVITY_OUT = ".agents/mcp_config.json";
export const GEN = "tools/gen/gen-mcp-configs.mjs";
export const CURSOR_ANCHOR = "${workspaceFolder}/";
export const CODEX_OPEN = "# GENERATED: mcp_servers — tools/gen/gen-mcp-configs.mjs from .mcp.json; edit that, not this block";
export const CODEX_CLOSE = "# /GENERATED";

/** Codex-only per-server options: `startup_timeout_sec` (Codex's default is 10 s) and comment lines printed
 *  above `tool_timeout_sec`. A server missing here gets neither. */
export const CODEX_OPTIONS = Object.freeze({
  "apex-tools": {
    startupTimeoutSec: 60,
    toolTimeoutComment: [
      "apex_verify_change_fast runs the whole fast gate; the default 60 s per-tool",
      "timeout would abort it.",
    ],
  },
  "playwright-official": { startupTimeoutSec: 60 },
  "chrome-devtools": { startupTimeoutSec: 60 },
  "js-debugger": { startupTimeoutSec: 60 },
  "apex-lsp": { startupTimeoutSec: 30 },
});

const tomlStr = (s) => JSON.stringify(String(s));
const tomlArr = (a) => `[${a.map(tomlStr).join(", ")}]`;

/** `.cursor/mcp.json`: the source with `args[0]` anchored at the workspace folder. */
export function renderCursor(cfg) {
  const mcpServers = Object.fromEntries(Object.entries(cfg.mcpServers).map(([name, row]) => [name, {
    ...row,
    ...(row.args ? { args: row.args.map((a, i) => (i === 0 && !a.startsWith("/") && !a.startsWith("$") ? CURSOR_ANCHOR + a : a)) } : {}),
  }]));
  return JSON.stringify({ ...cfg, mcpServers }, null, 2) + "\n";
}

/** `.agents/mcp_config.json`: Antigravity workspace MCP config (stdio inferred from `command`; `timeout` ms → `timeoutSeconds`). */
export function renderAntigravity(cfg) {
  const mcpServers = {};
  for (const [name, row] of Object.entries(cfg.mcpServers)) {
    const extra = Object.keys(row).filter((k) => !["type", "command", "args", "env", "timeout"].includes(k));
    if (extra.length) throw new Error(`${SRC} ${name}: ${extra.join(", ")} has no Antigravity mapping in ${GEN} — add one`);
    if ((row.type || "stdio") !== "stdio") throw new Error(`${SRC} ${name}: type ${row.type} has no Antigravity mapping in ${GEN}`);
    const out = { command: row.command };
    if (row.args) out.args = [...row.args];
    if (row.env) out.env = { ...row.env };
    if (row.timeout != null) {
      if (!Number.isInteger(row.timeout / 1000)) throw new Error(`${SRC} ${name}: timeout ${row.timeout} ms is not whole seconds`);
      out.timeoutSeconds = row.timeout / 1000;
    }
    mcpServers[name] = out;
  }
  return JSON.stringify({ mcpServers }, null, 2) + "\n";
}

/** The `[mcp_servers.*]` tables, one per source server in source order. Throws on a key Codex cannot take. */
export function renderCodexBlock(cfg, options = CODEX_OPTIONS) {
  const tables = [];
  for (const [name, row] of Object.entries(cfg.mcpServers)) {
    const extra = Object.keys(row).filter((k) => !["type", "command", "args", "timeout"].includes(k));
    if (extra.length) throw new Error(`${SRC} ${name}: ${extra.join(", ")} has no Codex mapping in ${GEN} — add one`);
    if ((row.type || "stdio") !== "stdio") throw new Error(`${SRC} ${name}: type ${row.type} has no Codex mapping in ${GEN}`);
    const opt = options[name] || {};
    const lines = [`[mcp_servers.${name}]`, `command = ${tomlStr(row.command)}`];
    if (row.args) lines.push(`args = ${tomlArr(row.args)}`);
    if (opt.startupTimeoutSec) lines.push(`startup_timeout_sec = ${opt.startupTimeoutSec}`);
    if (row.timeout != null) {
      if (!Number.isInteger(row.timeout / 1000)) throw new Error(`${SRC} ${name}: timeout ${row.timeout} ms is not whole seconds`);
      for (const c of opt.toolTimeoutComment || []) lines.push(`# ${c}`);
      lines.push(`tool_timeout_sec = ${row.timeout / 1000}`);
    }
    tables.push(lines.join("\n"));
  }
  return tables.join("\n\n") + "\n";
}

/** Splice the block into the current `.codex/config.toml`. Throws when either marker is missing. */
export function renderCodex(current, cfg, options = CODEX_OPTIONS) {
  const spliced = spliceMarked(current, CODEX_OPEN, CODEX_CLOSE, renderCodexBlock(cfg, options),
    { tail: "at-marker", searchFrom: "at-open" });
  if (spliced.missing === "open") throw new Error(`${CODEX_OUT}: marker line "${CODEX_OPEN}" not found — add it above the [mcp_servers.*] tables`);
  if (spliced.missing === "close") throw new Error(`${CODEX_OUT}: closing marker "${CODEX_CLOSE}" not found after the open marker`);
  return spliced.text;
}

/** @returns {[string, string][]} */
export function plannedOutputs(root = ROOT, options = CODEX_OPTIONS) {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, SRC), "utf8"));
  const codex = fs.readFileSync(path.join(root, CODEX_OUT), "utf8");
  return [
    [CURSOR_OUT, renderCursor(cfg)],
    [CODEX_OUT, renderCodex(codex, cfg, options)],
    [ANTIGRAVITY_OUT, renderAntigravity(cfg)],
  ];
}

/** Write or check both files. Exit: 0 clean, 1 drift, 2 bad argv or an unmappable source. `root` is for tests. */
export function run(argv = process.argv.slice(2), { root = ROOT, options = CODEX_OPTIONS } = {}) {
  const gated = argGate(argv, { tool: GEN });
  if (gated !== null) return gated;
  let outs;
  try { outs = plannedOutputs(root, options); } catch (e) {
    process.stderr.write(`gen-mcp-configs: ${e.message}\n`);
    return 2;
  }
  return emitAll(outs, argv, { gate: false, gen: GEN, root });
}

if (isMain(import.meta.url)) process.exit(run());
