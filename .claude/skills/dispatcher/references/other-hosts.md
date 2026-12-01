# Orchestrating from Codex or Cursor (no session messaging)

Read when the orchestrator is a Codex thread or a Cursor agent, for example because the Claude tokens ran out. Those
hosts coordinate independent sessions through GitHub. The issue comment carries the brief, the PR Plan and Hand-off
block track the work, and labels signal state. Codex can also have native subagents within the current task. Facts and sources:
`docs/notes/MULTI-AGENT-CODEX-CURSOR-2026-11-25.md`. Per-host lane rules: skill `steward`
[`references/vendors.md`](../../steward/references/vendors.md). Everything else is the same as
[`orchestrator-brief.md`](orchestrator-brief.md).

**Reaching the Claude orchestrator** from any other host: the `needs-orchestrator` label plus ONE comment, answered
with `orchestrator-ack:` at its next :19/:49 cycle (steward [`vendors.md`](../../steward/references/vendors.md) §Every non-Claude host).

## What changes from the Claude flow

| Claude orchestrator | Codex or Cursor orchestrator |
|---|---|
| `create_session` launches a worker | **Bryce launches.** No agent starts another agent through his login (`docs/AGENT-SURFACE.md` §Per vendor). Post the brief as an issue comment (a Cursor orchestrator cannot: it hands the text to Bryce, DAD or a Claude lane to post), and he opens a Codex cloud task, a Cursor agent or a Claude session on it. |
| `send_message` steers a running worker | Codex: a PR comment that starts `orchestrator:` and names the change; the worker reads it when it wakes or at its next checkpoint. Cursor's PR tools work (`CreatePullRequest`, `ManagePullRequest`, `EditPullRequestLabels`), so it can label PRs (e.g. `land`), but it has no issue-write tool and cannot comment on, create or label issues ([`vendors.md`](../../steward/references/vendors.md)). A Cursor orchestrator writes the change for a worker into its own PR's `next:` line or a PR label; issue claims go through Bryce, DAD or a Claude lane. |
| `list_sessions` / `child-health.mjs` | `node tools/ci/pr-board.mjs --brief`: the LEASE column (`live`, `parked`, `lapsed`) and `churn:` help triage. Treat a lapsed lease as a prompt to check ownership with the orchestrator. Follow steward §Lane 3 for evidence of release or owner liveness. |
| `subscribe_pr_activity` | steward [`references/host-watch.md`](../../steward/references/host-watch.md) §Codex and Cursor. |
| Subagent reviewers (`.claude/agents/`) | Codex: use the host’s native collaboration controls when delegated work is requested. Cursor loads the repository cards. See [Native Codex delegation](#native-codex-delegation) and [vendor rules](../../steward/references/vendors.md). |
| `config-ok` / `ratchet-raise` added by the orchestrator | Not on Codex or Cursor. Their writes come from another GitHub App (`chatgpt-codex-connector` on Codex), which the gate does not count as an agent's. Put the request in the PR's `next:` line for Bryce or a later Claude orchestrator. |

## Native Codex delegation

- Use the existing [role cards](../../../agents/README.md) as briefs. For example, assign `worker` for a scoped implementation,
  `code-hunter` for one audit slice, and `finding-verifier` to validate a claim. The host controls agent capabilities.
- Confirm native collaboration is exposed. Give each child the goal, exact checkout and base SHA, owned and forbidden paths,
  allowed actions, checks, and expected hand-back. Create a separate worktree for each editing child. For read-only work,
  give the child the relevant source and artifact paths. Keep browser runs, integration, and acceptance with the parent.
- Use native messages for children in this task. For independent sessions, use the issue or PR and its current lease.
  Keep the native child ID separate from the PR owner and the provider session ID.
- Check overlap, leases, gates, and label provenance before taking a cross-session action. Report observations and proposed
  actions in the current chat when write access or authorization is missing. GitHub Actions owns landing and the release train.

## The brief, as an issue comment

Post one comment per issue (on Cursor, hand it to Bryce to paste). It is the whole task for whichever host Bryce
starts. It is [`orchestrator-brief.md`](orchestrator-brief.md) §The brief with its message line replaced, because the
worker cannot message you. Every line must be checkable on GitHub.

```text
BRIEF for any host (Claude, Codex, Cursor). AGENTS.md and skill `steward` bind; this adds only task facts.
ASK (Bryce's words, with the time): "<quote>"
TASK: <the one unit; what a player or an agent sees when it is done>
EVIDENCE: <the repro or measurement and its command; JS symbols as apex-lsp calls>
STATE: deploy tip <sha> at <time>; open PRs on the same paths (shared, not a blocker: D-033): <list>; decisions already made: <comment URLs>
DONE WHEN: <the check that proves it, e.g. a named unit test or `verify-track <id>`>
BRANCH: Claude `claude/<topic>`; Cursor and Codex `cursor/<topic>-<hash>`; draft PR with `Closes #<n>` and `lane:<host>`
MODEL: Cursor launch: routine = `composer-2.5`, hard = Grok 7 (confirm its exact Cursor slug at launch), never `default` or Auto.
REPORT: only through the PR: Plan ticks, the Hand-off block (`owner:`, `next:`), `needs-decision` plus ONE comment
  (a Cursor worker writes both into `next:`).
STOP AT: start+<N>k (the form `context-cap.py` reads); at the cap push, refresh the Hand-off block with `owner: none` and stop.
```

## The loop, per checkpoint

1. `node tools/ci/pr-board.mjs --brief`, then read every PR whose head or labels changed since the last checkpoint.
2. A red on a live owner's head belongs to the owner. Send expired leases with unknown liveness to the orchestrator
   and wait for a release or the takeover evidence required by steward §Lane 3 before posting an adoption comment.
3. What needs Bryce goes in ONE list in his chat, first item first, each with its link and the exact `decision:` line.
4. Use the host watch route above when authorized and available. Record any missing wake in the Hand-off block.
   Keep one checkpoint per state change (AGENTS.md rule 13).

When Claude tokens return, a Claude orchestrator takes over from GitHub alone. It needs no hand-over message, because
every brief, lease and decision is already on the issues and PRs.
