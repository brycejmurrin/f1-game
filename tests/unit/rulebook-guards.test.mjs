/* rulebook-guards.test.mjs — one home per rule (system audit 2026-10-26, docs/notes/RULEBOOK-REWRITE-2026-10-26.md;
 * re-based on the 2026-10-27 orchestration redesign, docs/plans/2026-10-27-orchestration-redesign.md).
 *
 * The audit found the same rule restated in up to 15 instruction files, and ten topics where two copies said
 * different things. A copy is how a rule drifts: the next edit changes one place. This test pins (1) each canonical
 * rule SENTENCE to at most two files — its home plus one deliberate mirror — with the home among them, and (2) retired
 * mechanisms out of every instruction file. A pointer ("skill `steward` §Land") is fine; a restatement is not.
 *
 * Run: node --test tests/unit/rulebook-guards.test.mjs   (< 1 s)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";

/** Every file a session loads as instructions or memory. Symlinks (.agents/skills mirrors .claude/skills) are skipped. */
function instructionFiles() {
  const out = [];
  const add = (rel) => { const abs = path.join(ROOT, rel); if (fs.existsSync(abs) && !fs.lstatSync(abs).isSymbolicLink()) out.push(rel); };
  const walk = (dir, exts = [".md"], into = out) => {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(rel, exts, into);
      else if (exts.some((x) => e.name.endsWith(x))) into.push(rel);
    }
  };
  // docs/WORKERS.md is a retired stub since 2026-11-03 (the lane contract is skill `steward`), so it is not scanned.
  for (const f of ["AGENTS.md", "CLAUDE.md", ".github/pull_request_template.md", "docs/TESTING.md",
    "docs/VERIFICATION.md"]) add(f);
  for (const d of [".claude/rules", ".claude/skills", ".claude/agents", ".claude/memory"]) walk(d);
  // Other hosts' rule copies (#7854 P3): Cursor auto-loads .cursor/rules/*.mdc (most are generated twins of
  // .claude/rules, tools/gen/gen-cursor-rules.mjs), plus .cursor/BUGBOT.md and any future .cursor/skills; Codex reads
  // .codex/. They join the retired-mechanism scan only: a twin restates its source by design, so counting it in the
  // one-home tests below would double every rule sentence.
  const hosts = [];
  for (const d of [".cursor", ".codex"]) walk(d, [".md", ".mdc"], hosts);
  return { own: out, hosts };
}
const { own: FILES, hosts: HOST_FILES } = instructionFiles();
const text = new Map(FILES.map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8")]));
const hostText = new Map(HOST_FILES.map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8")]));

// [id, canonical sentence (regex), home]. Each regex matches the RULE as a sentence, not a tool name or a pointer.
const CANON = [
  ["hold label veto", /only veto is the `hold` label/i, "AGENTS.md"],
  ["GitHub lands PRs", /GitHub lands PRs; no session merges or\s+arms/i, "AGENTS.md"],
  // 2026-11-03 (plan §4.3): provenance, not relays — an agent's message or comment grants nothing.
  ["no authority", /an agent's message or comment grants nothing/i, "AGENTS.md"],
  // 2026-11-03: four lane-procedure sentences re-homed from AGENTS.md to skill `steward` (plan §4.4).
  ["sync rule", /never for\s+clean-behind/i, ".claude/skills/steward/SKILL.md"],
  ["merge commits only", /Merge commits only, never squash\s+or rebase/i, "AGENTS.md"],
  // 2026-11-18 (owner request): workers never cancel; the orchestrator's CI acts live in skill steward §CI.
  ["never cancel", /WORKERS NEVER CANCEL AN ACTIONS RUN/, "AGENTS.md"],
  // 2026-12-07 (CS-C): rule 12 no longer repeats loop steps 4–5; the loop block is the home.
  ["commit in two calls", /# 4\. stage in its own call/, "AGENTS.md"],
  ["push without a pipe", /no output pipe/i, "AGENTS.md"],
  // 2026-11-11 (decision 5, #5429): one reading of check-ins — event-driven, one fallback when the subscription is refused.
  ["no timers", /No timed\s+check-ins while it works/i, "AGENTS.md"],
  ["dirty ready flip", /ready flip\s+on a (?:dirty PR|CONFLICTING\/DIRTY head)\s+starts no CI/i, ".claude/skills/steward/SKILL.md"],
  ["no re-subscribe at land", /`unsubscribe_pr_activity`, and end: no re-subscribe/i, ".claude/skills/steward/SKILL.md"],
  ["first claimant fixes", /the first claimant fixes, the rest wait/i, ".claude/skills/steward/SKILL.md"],
  ["memory-change line", /`memory-change: <reason>`/, ".github/pull_request_template.md"],
  // Rule 11's build-at-deploy half (Bryce 2026-10-28, "Build at deploy"; docs/notes/DEPLOY-TIME-GEN-2026-10-28.md).
  ["built, never committed", /are built, never committed: gitignored/i, "AGENTS.md"],
];

test("each canonical rule sentence lives in its home and at most one other file", () => {
  const bad = [];
  for (const [id, re, home] of CANON) {
    const hits = FILES.filter((f) => re.test(text.get(f)));
    if (!hits.includes(home)) bad.push(`${id}: its home ${home} no longer states it (moved? re-point the regex)`);
    if (hits.length > 2) bad.push(`${id}: stated in ${hits.length} files (${hits.join(", ")}); keep the home, link to it elsewhere`);
  }
  assert.deepEqual(bad, [], bad.join("\n"));
});

// Retired mechanisms an instruction file must not teach again. A line that also says it is retired/superseded is history.
const RETIRED = [
  [/bash-guard(?:\.sh)? runs (?:the guards|`test:guards`)/i, "the in-PreToolUse commit suite (git pre-commit owns it)"],
  [/fleet-bus\.mjs|agent-msg\.mjs|who-is-on-it\.mjs|fleet-owner\.mjs|fleet-brief\.mjs|launch-lane\.mjs/, "the bus, claims board and launch-lane tools (retired 2026-10-27: GitHub is the only bus; docs/WORKERS.md)"],
  [/MERGE-HOLD:/, "the MERGE-HOLD body line (the `hold` label is the veto)"],
  [/```fleet\b|fleet-status:|@orchestrator BLOCKED/, "the PR fleet block and fleet-status line (the Hand-off block and labels replace them)"],
  [/GAME-SLOT|Merge Desk|merge holder|\bseed session\b|FLEET BUS WATCH/i, "slot pacing, desks, seeds and the bus watch (land.yml and the dispatcher replace them)"],
  [/send_later[^\n]*(?:50–55|50-55) min|50–55 min[^\n]*send_later/i, "the 50–55 min check-in timer (a lane ends at `land`; the dispatcher re-owns silence)"],
  [/3-min(?:ute)? tick/i, "the orchestrator tick"],
  [/\bSWEEP\b/, "the Merge Desk SWEEP hand-over"],
  [/ready cap\b/i, "the ready cap (retired 2026-10-16; DAD's \"Merge Desk ready cap\" flipped #8294 to draft twice, #8360 row 10)"],
  [/guards on the STAGED commit/i, "the STAGED-commit claim (the guards read the working tree; AGENTS.md rule 12)"],
  [/READY to ORCH/, "the READY-to-orchestrator hand-over (the `land` label is the request)"],
  // 2026-11-03 (docs/plans/2026-11-03-agent-surface-reset.md §4.2–4.4, §6): the agent surface reset.
  [/full `?tooling-fast`? (?:run )?is the pre-push floor|pre-push floor is (?:the )?full `?tooling-fast/i, "the full tooling-fast as the floor (the floor is `tooling-fast --changed`, AGENTS.md rule 3)"],
  [/bounded safety check-in/i, "the bounded safety check-in timer (a lane ends at `land`; rule 13 allows no timer)"],
  [/quoted relay/i, "quoted relays as a grant (provenance: Bryce's own label or `decision:` comment, AGENTS.md §Coordination)"],
  [/@parent\b/, "the `@parent` session alias (a question is `needs-decision` plus one comment)"],
  [/\brun-ci\b/, "the `run-ci` label (every draft push gets the fast tier plus a selected shard, plan §4.2)"],
  // 2026-11-30 (owner decision; .claude/rules/claude-config.md §Hooks, the bash-guard sentence): the GitHub MCP is no
  // longer a write route for any session; agents write with `gh api` REST. Matches a line that TEACHES a write through
  // it, not a read tool, a `tools:` list, a settings/hook row or history. #8329 row 2: also the bare `(issue_write`,
  // `MCP issue_write` and `with update_pull_request` phrasings that never name "GitHub MCP".
  [/\bwrites? go (?:by|through|via) (?:the )?(?:GitHub )?MCP|\b(?:by|through|via|with) (?:the )?GitHub MCP\b|GitHub MCP `?(?:create_pull_request|update_pull_request|issue_write|add_issue_comment|actions_run_trigger|run_workflow|cancel_workflow_run|rerun_failed_jobs)|^(?!tools:).*mcp__github__(?:create_|update_|issue_write|add_|actions_run_trigger|merge_|push_)|(?:\bMCP |\()`?issue_write\b|\bwith `?update_pull_request\b/i,
    "the GitHub MCP write route (retired 2026-11-30: agents write with `gh api` REST; .claude/rules/claude-config.md §Hooks)"],
];
const HISTORY = /retired|superseded|history|deleted|replaces? the|replace them|no longer|slated for removal|era\b|was \d+ ?min/i;

test("no instruction file teaches a retired mechanism", () => {
  const bad = [];
  for (const [f, body] of [...text, ...hostText]) {
    body.split("\n").forEach((line, i) => {
      for (const [re, why] of RETIRED) {
        if (!re.test(line) || HISTORY.test(line)) continue;
        bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)} — ${why}`);
      }
    });
  }
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("the scan covers the surfaces it claims (a moved tree must not turn this into a no-op)", () => {
  for (const f of ["AGENTS.md", ".claude/memory/MEMORY.md", ".github/pull_request_template.md",
    "docs/VERIFICATION.md", ".claude/skills/steward/SKILL.md", ".claude/skills/ship/SKILL.md",
    ".claude/skills/steward/references/labels.md"])
    assert.ok(text.has(f), `${f} is not scanned`);
  assert.ok(FILES.length > 50, `only ${FILES.length} instruction files found`);
  // Other hosts: the hand-written Cursor entry, one generated twin, Bugbot's rules; never a symlink mirror.
  for (const f of [".cursor/rules/apex-shared.mdc", ".cursor/rules/claude-config.mdc", ".cursor/BUGBOT.md"])
    assert.ok(hostText.has(f), `${f} is not scanned`);
  assert.ok(HOST_FILES.length >= 8, `only ${HOST_FILES.length} host rule files found`);
  assert.ok(![...FILES, ...HOST_FILES].some((f) => f.startsWith(".agents/")), "a symlink mirror is scanned twice");
});

test("AGENTS.md stays under Codex's native 32 KiB cap", () => {
  assert.ok(Buffer.byteLength(text.get("AGENTS.md"), "utf8") < 32 * 1024, "AGENTS.md is over 32 KiB");
});

test("the local floor command has one home: AGENTS.md rule 3 (no restated copies)", () => {
  const COPY = /tooling-fast(?:\.mjs)?\s+--changed\s+--jobs=3/;
  const bad = [];
  for (const [f, body] of text) {
    if (f === "AGENTS.md") continue;
    body.split("\n").forEach((line, i) => { if (COPY.test(line)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`); });
  }
  assert.deepEqual(bad, [], `point to "AGENTS.md rule 3" instead of restating the floor command:\n${bad.join("\n")}`);
});

test("every `owner: landing <owner>` example under .claude/skills carries `until` (#10704 F2-6)", () => {
  // tools/ci/lib/lease.mjs lapses a landing lease only when `until` is set: an example without it teaches a lease
  // that never lapses, so LAND-RED never fires. A bare `owner: landing` or `owner: landing …` is a reference, not
  // an example, and is exempt.
  const SPAN = /`owner: landing ([^`]*)`/g;
  const bad = [];
  let seen = 0;
  for (const [f, body] of text) {
    if (!f.startsWith(".claude/skills/")) continue;
    for (const m of body.matchAll(SPAN)) {
      const rest = m[1].trim();
      if (!rest || rest === "…") continue;
      seen++;
      if (!/\buntil\b/.test(rest)) bad.push(`${f}: ${m[0]}`);
    }
  }
  assert.ok(seen >= 3, `only ${seen} landing-owner examples found: the scan went blind`);
  assert.deepEqual(bad, [], `add \`until <ISO UTC>\` to:\n${bad.join("\n")}`);
});

// #14053 R-I8: imperative skill steps shed inline issue/decision cites; history lives in ## Why or DECISIONS.
test("#14053: steward, dispatcher, fleet and steward push.md carry no inline provenance before ## Why", () => {
  const PROV = /(?:\(#\d+|\bD-\d{3}\b|retro #|retro 20|Bryce,\s*20\d{2}|(?<!`)#\d{4,5}\b)/;
  const files = [
    ".claude/skills/steward/SKILL.md",
    ".claude/skills/steward/references/push.md",
    ".claude/skills/dispatcher/SKILL.md",
    ".claude/skills/fleet/SKILL.md",
  ];
  const bad = [];
  for (const f of files) {
    const raw = text.get(f) ?? fs.readFileSync(path.join(ROOT, f), "utf8");
    const head = raw.replace(/^---[\s\S]*?---\n/, "").split(/^## Why\b/m)[0];
    head.split("\n").forEach((line, i) => {
      if (PROV.test(line)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("gen-cursor-rules refuses a source named like a hand-written rule before unlinking anything (#11447 G13)", async () => {
  // The refusal used to run after the orphan sweep, so a refused write had already deleted orphan .mdc files; and
  // --check mkdir'd .cursor/rules. Both run on a temp tree through run()'s `root`, never the repo's own rules.
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const { run, HAND_WRITTEN } = await import("../../tools/gen/gen-cursor-rules.mjs");
  const hand = [...HAND_WRITTEN][0].replace(/\.mdc$/, "");
  const root = mkTmpDir("apex-cursor-rules-");
  fs.mkdirSync(path.join(root, ".claude/rules"), { recursive: true });
  fs.writeFileSync(path.join(root, ".claude/rules", `${hand}.md`), "# shadows the hand-written rule\n");
  fs.writeFileSync(path.join(root, ".claude/rules", "kept.md"), "# a real rule\n");
  const quiet = (fn) => {
    const [o, e] = [process.stdout.write, process.stderr.write];
    process.stdout.write = process.stderr.write = () => true;
    try { return fn(); } finally { process.stdout.write = o; process.stderr.write = e; }
  };
  assert.equal(quiet(() => run(["--check"], { root })), 2, "--check refuses the shadowing source");
  assert.ok(!fs.existsSync(path.join(root, ".cursor/rules")), "--check must not create .cursor/rules");
  fs.mkdirSync(path.join(root, ".cursor/rules"), { recursive: true });
  const orphan = path.join(root, ".cursor/rules", "orphan.mdc");
  fs.writeFileSync(orphan, "stale twin\n");
  assert.equal(quiet(() => run([], { root })), 2, "write mode refuses the shadowing source");
  assert.ok(fs.existsSync(orphan), "a refused run must leave the orphan on disk");
  assert.ok(!fs.existsSync(path.join(root, ".cursor/rules", "kept.mdc")), "a refused run writes nothing");
});
