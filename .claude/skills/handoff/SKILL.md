---
name: handoff
description: "Use when asked for a handoff or new-session prompt, context is long, a usage limit (429) nears, or a worker hits its cap. Not for: editing skills → agent-config; driving a PR → steward."
user-invocable: true
disable-model-invocation: true
---

# /handoff — a paste-ready cold-start prompt

A new session starts with no memory and an unfetched branch, so the hand-off
carries everything it needs. Never write a `HANDOFF` file to the repo root: a
cold clone cannot see it.

The cap is the brief's `STOP AT: compaction <n>` line (`compact-resume.mjs` stops it there) or `STOP AT: [start+]<N>k` line (or env `APEX_CTX_SOFT`/`APEX_CTX_HARD`, D-060); `.claude/hooks/context-cap.py` advises against the `k` form and refuses
spawns over the hard cap. A session without a brief has no cap: hand off when the user asks or the context is long.
On Codex, a thread owns one lane (status questions go to `pr-board`): offer a paste-ready
fresh-thread prompt after the 6th compaction or a topic change. Before idling, write the follow-up prompts into the PR's Hand-off block. Name no model or messaging route the host
does not expose.

1. **Push first.** A dirty tree or unverified work: commit it as WIP anyway, in two calls (`git add <paths>`, then
   `git commit`; AGENTS.md rule 12), and list what is unverified as **Not run**. If the commit hook's guards
   refuse, fix that guard row, or leave those paths unstaged and list them as "uncommitted, lost with this
   container". Then `git push -u origin <branch>`; `node tools/ci/handoff-check.mjs` confirms origin == HEAD.
2. **Facts**: `node tools/ci/session-status.mjs --summary --pr` for branch/PR/CI state (its Markdown feeds
   **Verified / Not run**; it is not the Hand-off block). Read the PR body for its Plan and Next step with
   `gh api repos/brycejmurrin/f1-game/pulls/<n> -q .body`. No PR yet → open a DRAFT PR (skill `steward`
   §Open; a hunt or survey files issues instead, below): the body is the durable log. Refresh its Plan and the ` ```handoff ` fence
   (`head`, `owner`, `next`; `.github/pull_request_template.md`) with `node tools/ci/gh-body.mjs` (skill `steward` §Push).
   **One fence.** The PR body holds exactly one ```handoff block. Refresh it in ONE call:
   `node tools/ci/gh-body.mjs --pr <n> --lease 4h --head --set 'next: …'` (`head:` = HEAD, lease renewed; at a
   code-left cap `--head --set 'owner: released <host>:<id>' --set 'next: …'` instead); never paste a second. `ship-pr --apply` refuses two. Read the PR body back: an
   updated body records the hand-off, but proves no successor was launched or acknowledged it.
   `node tools/ci/handoff-check.mjs [--pr <n>]` checks all three: origin head == HEAD, one fence, a current `head:`.
3. **The prompt**, in this order:
   - repo `brycejmurrin/f1-game`, branch, pushed head sha, PR number and URL
   - first: `node tools/ci/gh-body.mjs --adopt --pr <n>` (skill `steward` §Lane 3; it refuses a live lease)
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
  prompt in chat in ONE code block. Step 2's `--lease` renewal leaves a live lease the successor's `--adopt` refuses:
  end with `node tools/ci/gh-body.mjs --release --pr <n> --why "<what is left>"`. Add no `needs-owner` (skip the
  recipe it prints) unless the user leaves the PR to the fleet.
- **Unattended owner at its cap or stuck** (`context-cap.py` advises against the first `STOP AT` line of the
  session's brief): steps 1–2, then branch on `next:` per skill `steward` [`references/lane.md`](../steward/references/lane.md) §5.
  Code left: release with `node tools/ci/gh-body.mjs --release --pr <n> --why "<cap, what is left>"` after the
  step-2 call (it writes `owner: released <host>:<id>` and posts `releases PR #<n>`), add `needs-owner` (the
  recipe it prints) and end. A live lease without the release makes the takeover's `--adopt` refuse (#11992). Only a wait: no release, no `needs-owner`. A green draft with only
  ship left: finish it. No chat prompt: the takeover reads only the Hand-off block and the Plan.
- **Quota wall** (a usage-limit warning or a 429 `usage_limit_reached`; workers died on one and lost uncommitted
  work, #5844): in the fewest calls, NOW: commit WIP, push, one `gh-body … --head --set 'next: …'`; then end without
  arming a check-in; every wake re-hits the wall. Long waits: AGENTS.md rule 12.
- **Orchestrator ending** (a rotation on a lineage need; it otherwise compacts in place, D-068; a sentinel never
  does, it rotates): dispatcher [`references/rotation.md`](../dispatcher/references/rotation.md).

A hunt or survey session ends one way: skill `steward` `references/labels.md` §Hunt and survey output (issues; no docs
PR unless the brief names one). With no PR, its hand-off (`next:`, the prompt's facts) goes in the staging issue body
(`node tools/ci/gh-body.mjs --issue <n> …`).

Edits to this skill: `node --test tests/unit/handoff-check.test.mjs tests/unit/agent-config.test.mjs`.
