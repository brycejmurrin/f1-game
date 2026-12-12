---
name: handoff
description: "Use when asked for a handoff or a prompt for a new session, the context is long or near its limit, or a worker hits its cap. Not for: editing skills → agent-config; driving a PR → steward."
user-invocable: true
---

# /handoff — a paste-ready cold-start prompt

A new session starts with no memory and an unfetched branch, so the hand-off
carries everything it needs. Never write a `HANDOFF` file to the repo root: a
cold clone cannot see it.

The cap is the brief's `STOP AT: start+<N>k` line; `.claude/hooks/context-cap.py` advises against it and refuses
spawns over the hard cap. A session without a brief has no cap: hand off when the user asks or the context is long.
Before idling, write the follow-up prompts into the PR's Hand-off block. Name no model or messaging route the host
does not expose.

1. **Push first.** A dirty tree or unverified work: commit it as WIP anyway, in two calls (`git add <paths>`, then
   `git commit`; AGENTS.md rule 12), and list what is unverified as **Not run**. If the commit hook's guards
   refuse, fix that guard row, or leave those paths unstaged and list them as "uncommitted, lost with this
   container". Then `git push -u origin <branch>` and confirm on the remote:
   `git ls-remote origin refs/heads/<branch>` shows `git rev-parse HEAD`.
2. **Facts**: `node tools/ci/session-status.mjs --summary --pr` for branch/PR/CI state (its Markdown feeds
   **Verified / Not run**; it is not the Hand-off block). Read the PR body for its Plan and Next step with
   `gh api repos/brycejmurrin/f1-game/pulls/<n> -q .body`. No PR yet → open a
   DRAFT PR (skill `steward` §Open): the body is the durable log. Refresh its Plan and the ` ```handoff ` fence
   (`head`, `owner`, `next`; `.github/pull_request_template.md`) with `node tools/ci/gh-body.mjs` (skill `steward` §Push).
   **One fence.** The PR body holds exactly one ```handoff block. Edit it with `node tools/ci/gh-body.mjs --pr <n> --set 'next: …'`
   (or replace it in place); never paste a second. `ship-pr --apply` refuses two. Read the PR body back: an
   updated body records the hand-off, but proves no successor was launched or acknowledged it.
   `node tools/ci/handoff-check.mjs [--pr <n>]` checks all three: origin head == HEAD, one fence, a current `head:`.
3. **The prompt**, in this order:
   - repo `brycejmurrin/f1-game`, branch, pushed head sha, PR number and URL
   - first: ADOPT the PR exactly as skill `steward` §Lane 3 says (adopt comment, drop `needs-owner` if still set,
     write `owner:` in the Hand-off block; an orchestrator-launched owner may already have)
   - Goal in one sentence; Plan: the done / now / next items from the PR body
   - what is not run, unverified or red, with the exact command to reproduce
   - accessible evidence links; ignored `artifacts/` or `scratch/` paths are
     local to the old workspace unless separately transferred or published
   - first commands: inspect `git status` and read `AGENTS.md`; fetch `origin <branch>`, resolve
     `FETCH_HEAD` and compare it with the recorded pushed head. Create an isolated worktree from that SHA
     when another session owns the checkout; never switch its branch. Run
     `node tools/ci/session-status.mjs --summary --pr` from the resolved checkout
   - skills to load (`.claude/skills/README.md`), and the user's grants quoted
     with their time; no merge grant is implied
   - the rest of AGENTS.md `# Compact instructions` that applies: the `hold`,
     `needs-decision` and `claimed` labels you set, a run in flight and its log
     path (`artifacts/logs/<name>.log`), armed Monitor / background-task ids (so the
     successor can stop them), OWNED / FORBIDDEN paths
4. Keep it under ~25 lines and link the PR for detail. The PR body's Hand-off block is the one hand-off a lane
   leaves behind.

Endings by audience (steps 1–2 are shared):

- **Attended** (the user asked, or the context is long; no brief, so no cap advisory): steps 1–3, then output the
  prompt in chat in ONE code block. Add no `needs-owner` unless the user leaves the PR to the fleet.
- **Unattended owner at its cap or stuck** (skill `steward` §Lane 5; `context-cap.py` advises against the first
  `STOP AT` line of the session's brief): steps 1–2, then add `needs-owner` (the one-label `gh api` recipe in skill `steward` `references/labels.md`)
  and end. No chat prompt: the takeover reads only the Hand-off
  block and the Plan; the orchestrator launches it once no live owner names the PR.
- **Quota wall** (a usage-limit warning or a 429 `usage_limit_reached`; workers died on one and lost uncommitted
  work, #5844): do step 1 and refresh the Hand-off block NOW, before the next call, then end without arming a
  check-in; every wake re-hits the wall. Long waits: AGENTS.md rule 12.
- **Orchestrator ending** (a rotation on a lineage need; an orchestrator or sentinel otherwise compacts in place,
  D-068): dispatcher [`references/rotation.md`](../dispatcher/references/rotation.md).

A hunt or survey session ends one way: skill `steward` `references/labels.md` §Hunt and survey output (issues, never a docs PR).