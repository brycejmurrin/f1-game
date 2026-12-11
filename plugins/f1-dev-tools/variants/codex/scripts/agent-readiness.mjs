#!/usr/bin/env node
// Read host capability names only. Does not launch agents, read credentials or mutate configuration.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { outputPath, toolNames } from "./readiness.mjs";

// Exact provider-qualified names only. Hosted forms are candidate adapters,
// not evidence that a provider is connected or that its schema is compatible.
const EXTERNAL = {
  claude: {
    prefixes: ["mcp__claude_code_remote__", "mcp__claude_code__",
      "mcp__codex_apps__claude_code_remote_", "mcp__codex_apps__claude_code_"],
    operations: {
      launch: ["create_session"], message: ["send_message"],
      status: ["list_sessions", "get_session"], history: ["list_events"],
      interrupt: ["interrupt_session"], archive: ["archive_session"],
    },
  },
  cursor: {
    prefixes: ["mcp__cursor__", "mcp__cursor_cloud__", "mcp__cursor_cloud_agents__",
      "mcp__codex_apps__cursor_", "mcp__codex_apps__cursor_cloud_", "mcp__codex_apps__cursor_cloud_agents_"],
    operations: {
      launch: ["create_agent"], message: ["send_message"],
      status: ["list_agents", "get_agent", "list_cloud_agents", "list-cloud-agents", "batch_fetch_details", "batch-fetch-details"],
      history: ["get_conversation"], interrupt: ["cancel_agent"], archive: ["archive_agent"],
    },
  },
  codexCloud: {
    prefixes: ["mcp__codex_cloud__", "mcp__codex_apps__codex_cloud_"],
    operations: {
      launch: ["create_session", "create_task"], message: ["send_message"],
      status: ["list_sessions", "get_session", "list_tasks", "get_task"],
      history: ["read_thread", "read_task"], interrupt: ["interrupt_session", "cancel_task"],
      archive: ["archive_session", "archive_task"],
    },
  },
};

export function inspectAgents(names = null) {
  if (names !== null) names = toolNames(names);
  const matched = pattern => names === null ? [] : names.filter(name =>
    typeof pattern === "function" ? pattern(name) : pattern.test(name));
  const capability = pattern => {
    const tools = matched(pattern);
    return { exposure: names === null ? "UNKNOWN" : tools.length ? "EXPOSED_UNVERIFIED" : "NOT_EXPOSED", tools };
  };
  const native = {
    spawn: capability(/^collaboration\.spawn_agent$/),
    message: capability(/^collaboration\.send_message$/),
    followup: capability(/^collaboration\.followup_task$/),
    status: capability(/^collaboration\.list_agents$/),
    interrupt: capability(/^collaboration\.interrupt_agent$/),
    wait: capability(/^collaboration\.wait_agent$/),
  };
  const github = {
    issueRead: capability(/^mcp__(?:codex_apps__github_fetch_issue|github__issue_read)$/),
    prRead: capability(/^mcp__(?:codex_apps__github_get_pr_info|github__pull_request_read)$/),
    commentRead: capability(/^mcp__(?:codex_apps__github_fetch_issue_comments|github__issue_read)$/),
    commentWrite: capability(/^mcp__(?:codex_apps__github_add_comment_to_issue|github__add_issue_comment)$/),
    labelWrite: capability(/^mcp__(?:codex_apps__github_add_issue_labels|github__issue_write)$/),
    prUpdate: capability(/^mcp__(?:codex_apps__github_update_pull_request|github__update_pull_request)$/),
  };
  const route = rows => names === null ? "UNKNOWN"
    : rows.every(row => row.exposure === "EXPOSED_UNVERIFIED") ? "AVAILABLE_NEEDS_LIVE_TEST" : "INCOMPLETE";
  const coreControls = ["spawn", "message", "status", "wait"];
  const external = Object.fromEntries(Object.entries(EXTERNAL).map(([provider, definition]) => {
    const operations = Object.fromEntries(Object.entries(definition.operations).map(([operation, suffixes]) => {
      const candidates = new Set(definition.prefixes.flatMap(prefix => suffixes.map(suffix => prefix + suffix)));
      return [operation, capability(name => candidates.has(name))];
    }));
    const candidates = new Set(Object.values(operations).flatMap(row => row.tools));
    return [provider, { ...capability(name => candidates.has(name)), operations,
      routes: Object.fromEntries(Object.entries(operations).map(([operation, row]) => [operation, route([row])])) }];
  }));
  return {
    schemaVersion: 2, snapshot: names === null ? "UNKNOWN" : "SUPPLIED_UNVERIFIED",
    native, github,
    nativeRequirements: { team: coreControls, optional: ["followup", "interrupt"] },
    routes: {
      nativeTeam: route(coreControls.map(name => native[name])),
      nativeFollowupControl: route([native.followup]),
      nativeInterruptControl: route([native.interrupt]),
      githubHandoff: route(Object.values(github)),
    },
    external: {
      ...external,
      readAdapters: {
        claude: capability(/(?:^|_)apex_tools__apex_claude_agents$/),
        cursor: capability(/(?:^|_)apex_tools__apex_cursor_agents$/),
      },
      note: "Provider exposure means at least one exact provider-qualified operation is a candidate. Inspect each operation and route separately: list/status or messaging alone never establishes launch. Discover the actual schema and make a harmless verified service call; no external launch is certified here.",
    },
    serviceChecks: "NOT_RUN",
    limits: ["Native team controls do not address arbitrary chats or external sessions.",
      "A saved GitHub comment records coordination without confirming launch or acknowledgement.",
      "Local MCP declarations and installed skills do not prove host tool exposure."],
  };
}

export function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: {
    catalog: { type: "string" }, out: { type: "string" }, help: { type: "boolean" },
  } });
  if (values.help) {
    process.stdout.write("Usage: node scripts/agent-readiness.mjs [--catalog host-tools.json] [--out NEW_FILE]\nRead-only names; no agent launch, credentials, network calls or config changes.\n");
    return;
  }
  let names = null;
  if (values.catalog) {
    if (fs.statSync(values.catalog).size > 2 * 1024 * 1024) throw new Error("Catalog exceeds 2 MiB");
    names = toolNames(JSON.parse(fs.readFileSync(values.catalog, "utf8")));
  }
  const text = JSON.stringify(inspectAgents(names), null, 2) + "\n";
  if (values.out) fs.writeFileSync(outputPath(values.out), text, { flag: "wx" });
  process.stdout.write(text);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) { process.stderr.write(error.message + "\n"); process.exitCode = 1; }
}


