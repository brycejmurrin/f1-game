// agent-card-authority — what an in-session subagent card may hold (#8360 row 8).
//  1. No card steers sessions or writes to GitHub through an MCP server: no claude-code-remote or GitHub wildcard,
//     and only the named read tools of either server. A worker reaches GitHub through `gh api` in Bash (bash-guard
//     judges it) and its parent through SendMessage.
//  2. Each card's frontmatter scope hooks are pinned here, so a card edit that drops or rewires a guard fails CI
//     and the change has to edit this pin in plain sight. Decision on PROTECTED (#8360 row 8b): `.claude/agents/`
//     stays a ROUTINE config path. The card hooks are seatbelts on a subagent, which holds no power its parent
//     session lacks, so dropping one widens nothing past the parent; D-034 keeps PROTECTED to what enforces the gate.
//
// Run: node --test tests/unit/agent-card-authority.test.mjs   (< 1 s)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { ROOT } from "../helpers/root.mjs";
const AGENTS = path.join(ROOT, ".claude/agents");
const cards = () => fs.readdirSync(AGENTS).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
const front = (f) => /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(AGENTS, f), "utf8"))?.[1] || "";
const toolsOf = (f) => String(/^tools:\s*(.*)$/m.exec(front(f))?.[1] || "").split(/[,\s]+/).filter(Boolean);

const REMOTE_READS = new Set(["list_sessions", "get_session", "list_events", "get_event", "list_environments",
  "get_environment", "list_triggers", "get_trigger", "list_repos", "read_documentation"]);
const GITHUB_WRITE = /^(create|update|merge|add|delete|push|request|assign|submit|close|reopen|label|write|fork|rerun|cancel|run|dismiss|resolve|mark|star|manage|sub_issue_write|issue_write)/;

test("no card holds a session-steering or GitHub-writing MCP tool", () => {
  for (const f of cards()) {
    for (const t of toolsOf(f)) {
      assert.ok(!/^mcp__(claude-code-remote|github)(__\*)?$/.test(t), `${f}: ${t} grants a whole server that can steer sessions or write GitHub`);
      const remote = /^mcp__claude-code-remote__(.+)$/.exec(t)?.[1];
      if (remote) assert.ok(REMOTE_READS.has(remote), `${f}: ${t} is not a claude-code-remote read`);
      const gh = /^mcp__github__(.+)$/.exec(t)?.[1];
      if (gh) assert.ok(!GITHUB_WRITE.test(gh) && !/_write$/.test(gh), `${f}: ${t} writes to GitHub`);
    }
  }
});

// card → the hook script each matcher runs. Change a card's `hooks:` block and this pin together, in plain sight.
const READONLY = "tools/hooks/readonly-bash.sh";
const PIN = {
  "Explore.md": { Bash: READONLY },
  "ci-red-triage.md": { Bash: READONLY },
  "code-hunter.md": { Bash: READONLY },
  "conflict-resolver.md": {},
  "deploy-research.md": { Bash: READONLY },
  "finding-verifier.md": { Bash: READONLY },
  "gardener.md": { Bash: READONLY },
  "physics-contract-auditor.md": { Bash: READONLY },
  "pr-reviewer.md": { Bash: READONLY },
  "prior-art-scout.md": { Bash: READONLY },
  "sentinel-pass.md": { Bash: READONLY },
  "session-reader.md": { Bash: READONLY },
  "shepherd-pass.md": { Bash: READONLY },
  "surface-reviewer.md": { Bash: READONLY, "Write|Edit|MultiEdit|NotebookEdit": "tools/hooks/scratch-md-only.sh" },
  "track-surveyor.md": { "Write|Edit|MultiEdit|NotebookEdit": "tools/hooks/surveyor-scope.sh" },
  "verify-agent.md": { Bash: READONLY },
  "worker.md": {},
};

const hooksOf = (f) => {
  const out = {};
  let matcher = null;
  for (const line of front(f).split("\n")) {
    const m = /^\s*-\s*matcher:\s*"([^"]*)"/.exec(line);
    if (m) { matcher = m[1]; continue; }
    const c = /^\s*command:\s*"(.*)"\s*$/.exec(line);
    if (c && matcher !== null) {
      const script = /\$CLAUDE_PROJECT_DIR\/(\S+)/.exec(c[1])?.[1] || c[1];
      assert.ok(!(matcher in out), `${f}: two hooks on matcher ${matcher}; extend the pin to a list`);
      out[matcher] = script;
    }
  }
  return out;
};

test("every card's frontmatter scope hooks match the pin", () => {
  assert.deepEqual(cards(), Object.keys(PIN).sort(), "a card was added or removed: pin its hooks here");
  for (const f of cards()) assert.deepEqual(hooksOf(f), PIN[f], `${f}: its hooks: block drifted from the pin`);
});

test("a card with a read-only Bash hook and a Write tool still has a Write guard", () => {
  for (const f of cards()) {
    const tools = toolsOf(f);
    const hooks = hooksOf(f);
    if (hooks.Bash !== READONLY) continue;
    if (tools.some((t) => /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(t)))
      assert.ok(Object.keys(hooks).some((m) => /Write|Edit/.test(m)), `${f}: read-only Bash but an unguarded Write/Edit`);
  }
});
