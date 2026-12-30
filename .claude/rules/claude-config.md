---
paths:
  - ".claude/**"
---

# .claude/ config — loads with .claude/

- A PR whose diff touches a path matched by `CONFIG_PATH` (`tools/ci/merge-gate.mjs`, the one list) needs the
  `config-ok` label (merge-gate's `config` row reads the label event's actor, not a message). On a ROUTINE path the
  orchestrator's label counts; a PROTECTED one (`PROTECTED_CONFIG_PATH`: the gate's import closure, `land.yml`, every
  host's hooks and settings) needs Bryce's own tap (D-034).
- The deny and ask lists live in `.claude/settings.json` (`permissions.deny`, `permissions.ask`); a denied tool is
  refused outright, an asked one waits for Bryce in an attended session and is unavailable in a worker.
- Memory: `.claude/memory/` is restored one way at SessionStart (`memory-sync.sh restore`; the repo copy wins); edits
  to it belong in a memory-focused PR unless Bryce grants a combined one (`ready-gate` flags them on other PRs).
- Skills and agents live under `.claude/skills` / `.claude/agents`; keep the Codex mirror with
  `bash tools/env/mirror-skills.sh`. Cursor-only overrides: `.cursor/skills/steward/SKILL.md` (fast path, #13524) and
  `.cursor/agents/{Explore,ci-red-triage,code-hunter,finding-verifier,plan-architect,pr-reviewer,pre-push-checker,test-hardener,test-triage}.md`
  (#13789; `cursor-agents.test.mjs` pins the set). `npm run gen` writes the five with a `.claude/agents` twin
  (`gen-cursor-agents.mjs`): edit the Claude card. No other forks under `.cursor/skills/` or `.cursor/agents/`.
- One home per rule: a rule sentence lives in one file and others link to it
  (`tests/unit/rulebook-guards.test.mjs`; map in `docs/notes/RULEBOOK-REWRITE-2026-10-26.md`).
- `.claude/allow-protected` is runtime-only (untracked hatch); it is not in git.

## Hooks (wired by `.claude/settings.json`)

A refusal's message says what to do instead; that message is the rule. Hooks are a seatbelt against accidents, not
a security boundary: the Deploy-reset ruleset, `.githooks/` and CI bind. The Bash hooks read the simple commands a
shell would run (`shellparse.py`: compounds, substitutions, `bash -c`, wrappers and env prefixes), so text that only
mentions a rule never trips it; a command they cannot tokenise is refused.

- `session-start.sh` runs a bounded `npm ci`, builds `BUILT_PATHS`, sets the hooks path, names an open hatch and
  prints the orientation line; `memory-sync.sh` restores memory on a new session only (input `source` startup) and
  keeps a live memory edited since the last restore.
- `protect-files.sh` (Write/Edit/NotebookEdit) refuses a hand edit of a generated file or block (AGENTS.md rule 11;
  the list is derived from `tools/lib/generated-paths.mjs` and the generators' target lists, and an unreadable list
  refuses), a linked worktree's shared-contract file, and any guard file or `.claude/allow-*` hatch written by a
  subagent; a MAIN session writes a guard only under the hatch (#5849: editing a guard to lift a refusal is a
  retry). The one hatch: an untracked `.claude/allow-protected` a MAIN session creates for the assigned edit and
  removes after; it never lifts a rule for a subagent, and while it exists every guarded call and the SessionStart
  line say so.
- A card named in `.claude/hooks/agent_rules.py` (payload `agent_type`) is also held to its own `tools/hooks/` scope
  script by `bash-guard.sh` and `protect-files.sh`, since card frontmatter `hooks:` did not fire (#15217).
- `bash-guard.sh` (Bash) refuses kills by name (`pkill`, `killall`, `pgrep`/`pidof` piped or substituted into
  `kill`, fed to it through a variable such as `pids=$(pgrep x); kill $pids`, or into `xargs kill`) and a kill of a
  Chromium pid unless that kill carries `APEX_KILL_OK=1`; `git commit --no-verify` / `-n` and a hooks-path write or
  override; `gh run cancel` / `gh pr merge` / `gh pr ready` with any global flags, and their REST / GraphQL forms;
  a gh porcelain subcommand that is not a known read, a GraphQL mutation, a curl / wget write to api.github.com, an
  agent setting `APEX_GH_OWNER_WRITE`, and the `gh api` REST writes that would read as Bryce's own act (adding or
  removing `config-ok` / `hold` (but the orchestrator adds `config-ok` where the PR holds no PROTECTED path, D-042),
  adding `priority` / `ratchet-raise` from any session but the orchestrator (#7854 G1),
  replacing a label list, a `decision:` body, merge / auto-merge, refs, contents,
  settings, and any `/actions/` write but the orchestrator's re-run, dispatch or `-X POST …/runs/<id>/cancel`, Bryce
  2026-12-01; never force-cancel); other `gh api` REST writes pass,
  the agents' write route since the GitHub MCP retired (owner decision 2026-11-30); and for a subagent (payload `agent_id`) a browser run or a write to a guard file (a `git checkout` / `git restore` of
  its path, or of the root or an ancestor directory, and a `chmod` count as writes). A subagent's interpreter
  command must start with `export APEX_SUBAGENT=1` alone on its first line (the agent cards say so), else it is refused
  with the exact resend; the hook never rewrites a command (#9348). `launchChromium` (`tools/lib/harness.mjs`) refuses under it.
  `mcp-browser-guard.sh` judges an MCP call on its name and input (`apex_eval {vm:true}`, `debugger_node_test`,
  a tree-kind `apex_job_start`, `debugger_targets` and the js-debugger read-backs are no browser): a subagent never drives
  one, the main session opens none beside a live Playwright run, and a browser-use call waits while the browser lock is
  held or a browser job runs (`debug-chrome.mjs occupant`). `github-mcp-guard.sh` refuses a session merge or arm, an `issue_write` labels list that
  differs from the live labels by anything but ONE name, then the same label and `decision:` body rules as
  `bash-guard.sh`, from one table (`github_rules.py`, #8360 row 9), a force-cancel from any session, a run cancel, re-run or
  `ci.yml` / `pages.yml` dispatch from any session but the orchestrator (skill `steward` §CI), and an unparsable guarded call (the draft→ready flip
  is allowed: the Plan gate and the CI check judge it). `.githooks/pre-commit` owns `test:guards` for every host,
  with no skip (AGENTS.md §The loop step 5); `.githooks/pre-push` refuses force pushes, branch deletes and deploy-branch
  pushes.
- `context-cap.py` (Agent) advises on live context against the brief's first `STOP AT` (`<N>k`, or `start+<N>k`
  above the first turn's context) and refuses spawns over the hard cap, or when a capped session has no transcript (a
  transcript with no counted entry yet, a first turn, gets an advisory); `subagent-contract.py` flags a reporter agent's malformed report.
- Session lifecycle (advisory, never block): `compact-resume.mjs` (SessionStart matcher `compact`) re-injects what a
  compacted session resumes from (orchestrator / sentinel: `orch-restore.mjs` and the ```orchestrator block summary;
  others: branch, PR, `**now:**`, ```handoff); `session-report.mjs` (StopFailure, SessionEnd, and context-cap's first
  soft crossing) comments ONE `DEAD|CAP <session> <pr> <head7> <cause>` line on the session's PR, else on #1780 for an
  orchestrator or sentinel (a hook cannot `send_message`). Pilot: `docs/notes/COMPACT-IN-PLACE-PILOT-2026-12-04.md`.
- Advisory: `post-edit.sh` (a `js/` edit that does not parse or staled a generated file), `lsp-hint.py` (the
  apex-lsp call after a bare-symbol code search in any segment of a command, not a grep filtering a pipe; a subagent
  gets the exact apex-lsp call).
- Cursor (`.cursor/hooks.json`) and Codex (`.codex/hooks.json`) reach the same scripts through adapters; neither
  sends a subagent id per call, so the subagent rules hold in Claude Code only. Cursor cloud agents send MCP calls to
  `preToolUse` as `MCP:<tool>` (routed to the GitHub table); Codex guards `apply_patch` edits by path.
