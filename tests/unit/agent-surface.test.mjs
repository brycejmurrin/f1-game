// agent-surface.test.mjs — lockstep the wrap map to the MCP catalog + skills.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { cursorAsRoot } from "../helpers/agent-output-launch.mjs";
import { splitFrontmatter } from "../../tools/lib/frontmatter.mjs";
import { JOB_STATUS_WAIT_MAX } from "../../tools/mcp/apex-extras.mjs";
import { unlistedRoutes } from "../../tools/mcp/apex-workflows.mjs";

import { ROOT } from "../helpers/root.mjs";
const DOC = path.join(ROOT, "docs/AGENT-SURFACE.md");
const CATALOG = path.join(ROOT, "tools/mcp/apex-tools-mcp.json");
const SKILLS = path.join(ROOT, ".claude/skills");

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function parseTable(text, marker) {
  const i = text.indexOf(marker);
  assert.ok(i >= 0, `docs/AGENT-SURFACE.md missing ${marker}`);
  const rows = [];
  for (const line of text.slice(i).split("\n").slice(1)) {
    if (!line.startsWith("|")) {
      if (rows.length) break;
      continue;
    }
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (!cells[0] || /^[-:]+$/.test(cells[0]) || cells[0] === "MCP tool"
      || cells[0] === "CLI / action" || cells[0] === "Workflow") continue;
    rows.push(cells);
  }
  assert.ok(rows.length > 0, `${marker} table is empty`);
  return rows;
}

function stripTick(s) {
  return String(s || "").replace(/^`|`$/g, "");
}

test("wrap map names match tools/mcp/apex-tools-mcp.json", () => {
  const doc = fs.readFileSync(DOC, "utf8");
  const wrap = parseTable(doc, "<!-- WRAP-MAP -->");
  const catalog = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
  const mapped = wrap.map((r) => stripTick(r[0])).sort();
  const listed = [...catalog.tools].sort();
  assert.deepEqual(mapped, listed, "AGENT-SURFACE wrap table drifted from apex-tools-mcp.json");
});

// #13552 K11: every `apex_*` name the doc spells must be a registered tool. A
// trailing `_` (from `apex_job_*`) is a family: some tool must start with it.
function unregisteredApexNames(text, tools) {
  const names = new Set(text.match(/\bapex_[a-z0-9_]+/g) || []);
  return [...names].filter((n) => n.endsWith("_")
    ? !tools.some((t) => t.startsWith(n))
    : !tools.includes(n)).sort();
}

test("unregisteredApexNames flags a retired name and accepts a family glob", () => {
  const tools = ["apex_job_start", "apex_status"];
  assert.deepEqual(unregisteredApexNames("`apex_status`, `apex_job_*`, `apex_locations`", tools),
    ["apex_locations"]);
});

test("docs/AGENT-SURFACE.md names no apex_* tool missing from apex-tools-mcp.json", () => {
  const { tools } = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
  assert.deepEqual(unregisteredApexNames(fs.readFileSync(DOC, "utf8"), tools), [],
    "retired apex_* names: delete them or name the CLI instead");
});

test("the workflow-routes table names only listed tools", () => {
  const rows = parseTable(fs.readFileSync(DOC, "utf8"), "| Workflow | Tool | Inputs |");
  const unlisted = rows.map((r) => stripTick(r[1])).filter((n) => unlistedRoutes.has(n));
  assert.deepEqual(unlisted, [], "name the listed router (e.g. apex_harness {op}), not an unlisted route");
});

test("every job status wait figure equals JOB_STATUS_WAIT_MAX", () => {
  const figures = [...fs.readFileSync(DOC, "utf8").matchAll(/`wait`[^.\n]*?(?:at most |1–)(\d+)/g)].map((m) => Number(m[1]));
  assert.ok(figures.length >= 2, "expected the doc to state the job status wait limit");
  assert.deepEqual(figures.filter((n) => n !== JOB_STATUS_WAIT_MAX), []);
});

test("every wrap row has a real CLI (or built-in) and a real skill", () => {
  const doc = fs.readFileSync(DOC, "utf8");
  const wrap = parseTable(doc, "<!-- WRAP-MAP -->");
  const missing = [];
  for (const [mcp, cliRaw, kind, skillRaw] of wrap) {
    assert.match(stripTick(mcp), /^apex_/, `${mcp} is not an apex_* name`);
    assert.match(kind, /^(tree|browser)$/, `${mcp} kind must be tree|browser`);
    const cli = stripTick(cliRaw);
    if (cli !== "built-in") {
      const file = path.join(ROOT, "tools", cli);
      if (!fs.existsSync(file)) missing.push(`${mcp} CLI ${cli}`);
    }
    const skill = stripTick(skillRaw);
    assert.notEqual(skill, "—", `${mcp} wrap row must name a skill`);
    assert.notEqual(skill, "-", `${mcp} wrap row must name a skill`);
    const dir = path.join(SKILLS, skill);
    if (!fs.existsSync(path.join(dir, "SKILL.md"))) missing.push(`${mcp} skill ${skill}`);
  }
  assert.deepEqual(missing, [], "wrap map points at a missing CLI or skill");
});

test("server table names the attached servers and the four that left", () => {
  const doc = read("docs/AGENT-SURFACE.md");
  for (const name of ["apex-lsp", "apex-tools", "browserstack", "chrome-devtools", "js-debugger", "playwright-official"]) {
    assert.match(doc, new RegExp(`\\*\\*${name}\\*\\*`), `AGENT-SURFACE.md must name **${name}**`);
  }
  // Removed 2026-09 — still documented as CLI-only so nobody re-adds them blind.
  for (const gone of ["probe", "tinyfish", "chrome-devtools-official"]) {
    assert.match(doc, new RegExp(`\\*\\*${gone}\\*\\*`), `AGENT-SURFACE.md must explain why **${gone}** left`);
  }
  assert.match(doc, /browser_\*/);
  assert.match(doc, /playwright-mcp\.sh/);
  assert.match(doc, /probe-mcp\.py chrome-start/);
  assert.match(doc, /deploy-research/);
  const cfg = JSON.parse(read(".mcp.json"));
  assert.deepEqual(Object.keys(cfg.mcpServers).sort(), [
    "apex-lsp",
    "apex-tools",
    "chrome-devtools",
    "js-debugger",
    "playwright-official",
  ]);
  const cursor = JSON.parse(read(".cursor/mcp.json"));
  assert.deepEqual(cursorAsRoot(cursor), cfg, ".cursor/mcp.json must lockstep .mcp.json (after its ${workspaceFolder}/ anchor)");
});

test("never-wrap table names the load-bearing refuses", () => {
  const doc = fs.readFileSync(DOC, "utf8");
  const never = parseTable(doc, "<!-- NEVER-WRAP -->")
    .map((r) => r.join(" "))
    .join("\n");
  for (const need of [
    "test-bg.mjs",
    "verify-change.mjs",
    "--fast",
    "bump-cache.mjs --apply",
    "github.io",
    "tinyfish",
  ]) {
    assert.match(never, new RegExp(need.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      `never-wrap table must name ${need}`);
  }
});

test("mcp-smoke is a CLI, not an apex_* wrap", () => {
  const doc = read("docs/AGENT-SURFACE.md");
  assert.match(doc, /mcp-smoke/);
  assert.match(read("tools/README.md"), /mcp-smoke\.mjs/);
  const catalog = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
  assert.ok(!catalog.tools.includes("apex_mcp_smoke"));
  assert.ok(!catalog.tools.includes("apex_smoke"));
});

test("indexes point at AGENT-SURFACE.md", () => {
  const need = [
    "AGENTS.md",
    "docs/README.md",
    ".claude/skills/README.md",
    "tools/README.md",
    "docs/research/APEX-TOOLS-MCP.md",
    ".claude/skills/check-changes/SKILL.md",
    ".claude/skills/mcp-probe/SKILL.md",
    ".claude/agents/README.md",
    ".cursor/rules/apex-shared.mdc",
  ];
  const missing = need.filter((rel) => !read(rel).includes("AGENT-SURFACE.md"));
  assert.deepEqual(missing, [], "an index lost the AGENT-SURFACE.md pointer");
});

test("bootstrap contract is documented for Cloud + desktop", () => {
  const doc = read("docs/AGENT-SURFACE.md");
  assert.match(doc, /^## Bootstrap \(auto-setup\)/m);
  assert.match(doc, /\.cursor\/environment\.json/);
  assert.match(doc, /Integrations & MCP/);
  assert.match(doc, /\.agents\/skills/);
  assert.match(doc, /Codex/);
  assert.match(doc, /Layout principles/);
  assert.match(read("AGENTS.md"), /Available workflows/);
  const agents = read("AGENTS.md");
  // 2026-11-03: the Cursor Cloud bootstrap facts (mcpServerAllowlist) live in AGENT-SURFACE.md §Bootstrap only.
  assert.match(doc, /mcpServerAllowlist/);
  assert.match(agents, /\.agents\/skills/);
  assert.match(read("CLAUDE.md"), /@AGENTS\.md/);
  const settings = JSON.parse(read(".claude/settings.json"));
  // #9424: exactly the catalog servers; browserstack is opt-in (tools/mcp/browserstack.mcp.json), not approved here.
  assert.deepEqual(
    [...(settings.enabledMcpjsonServers || [])].sort(),
    ["apex-lsp", "apex-tools", "chrome-devtools", "js-debugger", "playwright-official"],
    ".claude/settings.json must approve exactly the catalog servers",
  );
  assert.match(doc, /enabledMcpjsonServers/);
  // Interactive host-browser MCP → survey-ui-matrix / css-play; batch shots stay playwright-probe (CLI).
  const hostRow = doc.split('\n').find((l) => l.includes('**playwright-official**')) || '';
  assert.match(hostRow, /survey-ui-matrix/);
  assert.match(hostRow, /css-play/);
  assert.doesNotMatch(hostRow, /Skills \*\*playwright-probe\*\*/);

});

test("Codex skill mirror locksteps .claude/skills via symlinks", () => {
  const claude = path.join(ROOT, ".claude/skills");
  const codex = path.join(ROOT, ".agents/skills");
  assert.ok(fs.existsSync(codex), ".agents/skills missing — Codex will not see project skills");
  const names = fs.readdirSync(claude).filter((n) => {
    try { return fs.statSync(path.join(claude, n)).isDirectory(); }
    catch { return false; }
  }).sort();
  const mirrored = fs.readdirSync(codex).sort();
  assert.deepEqual(mirrored, names, ".agents/skills must mirror every .claude/skills dir");
  const broken = [];
  for (const name of names) {
    const link = path.join(codex, name);
    const st = fs.lstatSync(link);
    if (!st.isSymbolicLink()) {
      broken.push(`${name} is not a symlink`);
      continue;
    }
    const target = fs.readlinkSync(link);
    if (target !== `../../.claude/skills/${name}`) {
      broken.push(`${name} → ${target} (want ../../.claude/skills/${name})`);
    }
    if (!fs.existsSync(path.join(link, "SKILL.md"))) {
      broken.push(`${name} does not resolve to SKILL.md`);
    }
  }
  assert.deepEqual(broken, [], "Codex skill mirror broken");
});

test("Codex .codex/config.toml MCP servers lockstep .mcp.json", () => {
  const cfg = JSON.parse(read(".mcp.json"));
  const toml = read(".codex/config.toml");
  assert.match(toml, /trusted/i);
  const names = Object.keys(cfg.mcpServers).sort();
  assert.deepEqual(names, ["apex-lsp", "apex-tools", "chrome-devtools", "js-debugger", "playwright-official"]);
  for (const name of names) {
    assert.match(toml, new RegExp(`\\[mcp_servers\\.${name.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}\\]`),
      `.codex/config.toml missing [mcp_servers.${name}]`);
    const srv = cfg.mcpServers[name];
    assert.match(toml, new RegExp(`command\\s*=\\s*"${srv.command}"`),
      `${name} command must match .mcp.json`);
    for (const arg of srv.args) {
      assert.match(toml, new RegExp(`"${arg.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}"`),
        `${name} args must include ${arg}`);
    }
  }
  assert.match(read("docs/AGENT-SURFACE.md"), /\.codex\/config\.toml/);
  assert.match(read("AGENTS.md"), /\.codex\/config\.toml/);
});

test("MCP descriptions state tree vs browser", () => {
  const src = read("tools/mcp/apex-tools-mcp.mjs");
  assert.match(src, /docs\/AGENT-SURFACE\.md/);
  // Read the public registry: tool descriptors can be imported from focused modules.
  const registry = JSON.parse(execFileSync(process.execPath,
    [path.join(ROOT, "tools/mcp/apex-tools-mcp.mjs"), "list-tools"],
    { cwd: ROOT, encoding: "utf8", timeout: 10000 }));
  const tools = new Map(registry.map((tool) => [tool.name, tool]));
  const wrap = parseTable(fs.readFileSync(DOC, "utf8"), "<!-- WRAP-MAP -->");
  assert.deepEqual([...tools.keys()].sort(), wrap.map(([name]) => stripTick(name)).sort());
  for (const [mcp, , kind] of wrap) {
    const name = stripTick(mcp);
    const description = tools.get(name).description;
    assert.match(description, kind === "browser" ? /^Browser\b/ : /^Tree\b/,
      `${name} description must state ${kind}`);
    if (kind === "browser") assert.match(description, /\block\b/i,
      `${name} browser description must document the lock`);
  }
});

/* ── FRONTMATTER KEYS THE HOSTS ACTUALLY READ ──────────────────────────────
   Every key in an agent's or a skill's frontmatter is read by Claude Code, by
   Cursor, or by the Agent Skills spec — or by nothing, silently. `readonly` and
   `is_background` are Cursor's (Claude Code enforces read-only through `tools:`
   and background through `background:`); `paths:` is Claude Code's file-scoped
   auto-load. A key outside these lists is a typo or a field the docs never had,
   and it fails here instead of being ignored forever (2026-09-22, from the
   agent-config study: code.claude.com/docs/en/sub-agents, /skills,
   cursor.com/docs/subagents, agentskills.io/specification). */
const AGENT_KEYS = new Set([
  // Claude Code sub-agents
  "name", "description", "tools", "disallowedTools", "model", "permissionMode", "maxTurns",
  "skills", "mcpServers", "hooks", "memory", "background", "omitClaudeMd", "effort", "background", "isolation", "color",
  "initialPrompt",
  // Cursor subagents
  "readonly", "is_background",
]);
const SKILL_KEYS = new Set([
  // Claude Code skills
  "name", "description", "allowed-tools", "model", "context", "agent", "hooks", "paths",
  "user-invocable", "disable-model-invocation", "when_to_use", "argument-hint", "effort", "background",
  // Agent Skills spec (agentskills.io)
  "license", "compatibility", "metadata",
]);
const frontmatterKeys = (text) => {
  const split = splitFrontmatter(text);
  assert.ok(split.matched, "missing YAML frontmatter");
  return split.fm.split("\n").filter((l) => /^[A-Za-z_-]+\s*:/.test(l)).map((l) => l.split(":")[0].trim());
};

// A `tools:` entry names a whole MCP server as `mcp__<server>__*` or one tool by its full name;
// the bare `mcp__<server>` form matches nothing in `tools:` (code.claude.com/docs/en/sub-agents
// §Available tools, read 2026-11-03), so an agent that listed servers that way had no MCP at all.
test("every MCP entry in an agent's tools: is mcp__<server>__* or a full tool name", () => {
  const bad = [];
  for (const f of fs.readdirSync(path.join(ROOT, ".claude/agents")).filter((n) => n.endsWith(".md") && n !== "README.md")) {
    const { fm } = splitFrontmatter(fs.readFileSync(path.join(ROOT, ".claude/agents", f), "utf8"));
    const tools = (fm.match(/^tools:\s*(.*)$/m)?.[1] || "").split(/[,\s]+/).filter(Boolean);
    for (const t of tools) if (t.startsWith("mcp__") && !/^mcp__[A-Za-z0-9_-]+__(\*|[A-Za-z0-9_]+)$/.test(t)) bad.push(`${f}: ${t}`);
    for (const k of ["readonly", "is_background", "memory"]) if (new RegExp(`^${k}:`, "m").test(fm)) bad.push(`${f}: ${k}: (undocumented or retired key)`);
  }
  assert.deepEqual(bad, []);
});

test("every agent and skill frontmatter key is one a host documents", () => {
  // Negative control: the misspellings Claude Code would silently ignore
  // (fails open — a dropped disallowedTools or permissionMode is a lost guard).
  for (const typo of ["max_turns", "disallowed-tools", "permission_mode", "isBackground", "read_only"])
    assert.ok(!AGENT_KEYS.has(typo) && frontmatterKeys(`---\n${typo}: x\n---\n`).includes(typo), `${typo} must be caught`);
  const bad = [];
  for (const f of fs.readdirSync(path.join(ROOT, ".claude/agents")).filter((n) => n.endsWith(".md") && n !== "README.md")) {
    for (const k of frontmatterKeys(fs.readFileSync(path.join(ROOT, ".claude/agents", f), "utf8")))
      if (!AGENT_KEYS.has(k)) bad.push(`.claude/agents/${f}: ${k}`);
  }
  const cursorAgents = path.join(ROOT, ".cursor/agents");
  if (fs.existsSync(cursorAgents)) {
    const CURSOR_ONLY = new Set(["name", "description", "model", "readonly", "is_background"]);
    for (const f of fs.readdirSync(cursorAgents).filter((n) => n.endsWith(".md"))) {
      const text = fs.readFileSync(path.join(cursorAgents, f), "utf8");
      for (const k of frontmatterKeys(text)) {
        if (!AGENT_KEYS.has(k)) bad.push(`.cursor/agents/${f}: ${k}`);
        if (!CURSOR_ONLY.has(k)) bad.push(`.cursor/agents/${f}: ${k} (Cursor-only tree — drop Claude Code keys)`);
      }
      const { fm } = splitFrontmatter(text);
      // Cloud probes 2026-12-14: readonly:true on CreateAgent subagents is honored; gate cards still need shell in the body.
      assert.match(fm, /^readonly:\s*true/m, `.cursor/agents/${f} must set readonly: true (CreateAgent subagent contract)`);
      assert.match(
        text,
        /Never.*Write|never edit|READ-ONLY|no write tool|no source edits|not edits/i,
        `.cursor/agents/${f} must state the no-edit rule in the body`,
      );
    }
  }
  for (const d of fs.readdirSync(SKILLS).filter((n) => fs.existsSync(path.join(SKILLS, n, "SKILL.md")))) {
    for (const k of frontmatterKeys(fs.readFileSync(path.join(SKILLS, d, "SKILL.md"), "utf8")))
      if (!SKILL_KEYS.has(k)) bad.push(`.claude/skills/${d}/SKILL.md: ${k}`);
  }
  assert.deepEqual(bad, [], "a frontmatter key no host documents is silently ignored — fix the key or add it here with its source");
});

/* A forked skill runs in a subagent: `agent:` must name one that exists (a
   file in .claude/agents/ or a host builtin), and `context: fork` must be set
   alongside it — `agent:` without the fork is ignored, and a fork without an
   agent runs as general-purpose by default, which is fine but must be said.
   The three that fork are the ones whose OUTPUT is the problem (batch frames,
   a UI matrix walk, a circuit survey): the parent gets the report, not the
   dumps (2026-09-22). */
const BUILTIN_AGENTS = new Set(["general-purpose", "Explore", "Plan"]);
// Browser workflows run in the parent. survey-track stopped forking on 2026-10-14
// when it absorbed the multi-circuit campaign (track-realism), which the parent
// must run: the parent spawns one track-surveyor subagent per circuit instead.
// challenge (2026-10-30) forks on purpose: it is a read-only one-pass reviewer with no browser and no conversation
// history (the PR is its only input), the opposite of survey-track's parent-run campaign.
const FORKED_SKILLS = ["challenge"];
// A cost-bearing user-level skill that Claude may fire on its own is the trigger layer's main risk
// (docs/notes/ORCHESTRATION-ROLES-2026-10-30.md): exactly these set disable-model-invocation: true.
const USER_ONLY_SKILLS = ["challenge", "handoff", "needs", "new-orch", "round", "seat", "ship", "train"];
// challenge/ship: user slash-table; handoff/round: explicit brief only (#13524 PR3). fleet/dispatcher must stay model-invokable (fleetLoadLine / launches).
// #13328: /needs /new-orch /seat /train are Bryce's phone commands.
const LAUNCH_SKILL_NO_DISABLE = ["dispatcher", "fleet"];
test("every skill with agent: names an existing subagent or a builtin, and forks", () => {
  const agents = new Set(fs.readdirSync(path.join(ROOT, ".claude/agents"))
    .filter((n) => n.endsWith(".md") && n !== "README.md").map((n) => n.replace(/\.md$/, "")));
  const forked = [];
  const userOnly = [];
  for (const d of fs.readdirSync(SKILLS).filter((n) => fs.existsSync(path.join(SKILLS, n, "SKILL.md")))) {
    const { fm } = splitFrontmatter(fs.readFileSync(path.join(SKILLS, d, "SKILL.md"), "utf8"));
    const agent = /^agent:\s*(\S+)\s*$/m.exec(fm)?.[1];
    const fork = /^context:\s*fork\s*$/m.test(fm);
    if (agent) assert.ok(agents.has(agent) || BUILTIN_AGENTS.has(agent), `${d}: agent: ${agent} is neither .claude/agents/${agent}.md nor a builtin`);
    if (agent) assert.ok(fork, `${d}: agent: without context: fork is ignored`);
    if (fork) forked.push(d);
    if (/^disable-model-invocation:\s*true\s*$/m.test(fm)) userOnly.push(d);
  }
  assert.deepEqual([forked.sort(), userOnly.sort()], [[...FORKED_SKILLS].sort(), [...USER_ONLY_SKILLS].sort()], "the forked or user-only set changed — update the lists and their reasons here");
});

test("fleet and dispatcher stay model-invokable (launch briefs call the Skill tool)", () => {
  const bad = [];
  for (const name of LAUNCH_SKILL_NO_DISABLE) {
    const text = fs.readFileSync(path.join(SKILLS, name, "SKILL.md"), "utf8");
    if (/^disable-model-invocation:\s*true\s*$/m.test(splitFrontmatter(text).fm)) bad.push(name);
  }
  assert.deepEqual(bad, [], "fleetLoadLine and orchestrator launches need Skill-tool load");
});

// 2026-11-03: skill `paths:` is allowed again (code.claude.com/docs/en/skills documents it as additive
// file-scoped auto-load); the skill-descriptions unit test checks that every `paths:` glob resolves.

/* Saved workflows (.claude/workflows/*.js) run in the Workflow tool's async
   harness, so `node --check` cannot parse them (top-level await/return,
   `export const meta`). Parse each as an async function body instead, and pin
   that every `agentType:` they name is a file in .claude/agents/ — a typo
   there silently falls back to nothing at run time. code-survey and
   total-audit route finders, verifiers and the prior-art seed through the
   purpose-built agents (2026-10-14), so they must keep naming them. */
const WORKFLOWS = path.join(ROOT, ".claude/workflows");
test("every saved workflow parses and names only existing agentTypes", () => {
  const agents = new Set(fs.readdirSync(path.join(ROOT, ".claude/agents"))
    .filter((n) => n.endsWith(".md") && n !== "README.md").map((n) => n.replace(/\.md$/, "")));
  const AsyncFunction = (async () => {}).constructor;
  const named = {};
  for (const f of fs.readdirSync(WORKFLOWS).filter((n) => n.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(WORKFLOWS, f), "utf8");
    assert.match(src, /^export const meta = \{/m, `${f}: must start with export const meta`);
    assert.doesNotThrow(() => new AsyncFunction("agent", "parallel", "pipeline", "phase", "log", "args", "budget", "workflow",
      src.replace(/^export const meta/m, "const meta")), `${f}: does not parse as an async body`);
    const titles = new Set([...src.matchAll(/\{\s*title:\s*'([^']+)'/g)].map((m) => m[1]));
    for (const m of src.matchAll(/phase(?:\(|:\s*)'([^']+)'/g)) assert.ok(titles.has(m[1]), `${f}: phase '${m[1]}' has no meta.phases entry`);
    named[f] = [...src.matchAll(/agentType\s*:\s*[^'"\n,}]*['"]([\w-]+)['"]/g)].map((m) => m[1]);
    for (const t of named[f]) assert.ok(agents.has(t), `${f}: agentType '${t}' is not .claude/agents/${t}.md`);
  }
  for (const [f, want] of [["code-survey.js", ["code-hunter", "finding-verifier", "prior-art-scout"]],
    ["total-audit.js", ["code-hunter", "finding-verifier", "prior-art-scout", "surface-reviewer"]]]) {
    for (const t of want) assert.ok((named[f] || []).includes(t), `${f}: no longer routes through ${t}`);
  }
});


/* code-survey and total-audit call themselves whole-tree. Circuits and unowned js/ dirs come from a run-time
   slice plan; every OTHER js/ dir must be owned by a static slice's `dirs:` list, so a new directory is never
   silently skipped when the plan step fails (the 2026-11-09 audit found six dirs no slice read). */
test("every js/ directory is owned by a workflow slice (circuits come from the run-time plan)", () => {
  const jsDirs = fs.readdirSync(path.join(ROOT, "js"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `js/${d.name}/`);
  for (const f of ["code-survey.js", "total-audit.js"]) {
    const src = fs.readFileSync(path.join(WORKFLOWS, f), "utf8");
    const owned = new Set([...src.matchAll(/dirs:\s*\[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])));
    const bad = [];
    const need = (re, why) => { if (!re.test(src)) bad.push(`${f}: ${why}`); };
    const never = (re, why) => { if (re.test(src)) bad.push(`${f}: ${why}`); };
    need(/slicePlan|const PLAN = /, "lost the run-time slice plan");
    need(/chunk\(PLAN\.circuits/, "circuits must be chunked from the run-time plan");
    never(/FIRST 20|LAST 20/, "a static circuit split skips circuits past the 40th");
    const missing = jsDirs.filter((d) => d !== "js/circuits/" && !owned.has(d));
    if (missing.length) bad.push(`${f}: no slice owns ${missing.join(", ")} — add it to a slice's dirs: and scope`);
    never(/require\(['"]node:/, "require() is null inside a workflow");
    never(/`\.replace\(/, "String.replace on a prompt splices $& from finding text; use a template");
    need(/(refutes|refCount)\[i\] === heard\[i\]/, "a high finding every answering verifier refuted must die");
    need(/agentsSpawned/, "the run must report how many agents it spawned");
    assert.deepEqual(bad, [], bad.join("\n"));
  }
});
