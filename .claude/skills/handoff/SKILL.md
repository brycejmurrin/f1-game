---
name: handoff
description: "Use when asked for a handoff or a prompt for a new session, the context is long or near its limit, or a worker hits its cap. Not for: editing skills → agent-config; driving a PR → steward."
user-invocable: true
---

# /handoff — a paste-ready cold-start prompt

A new session starts with no memory and an unfetched branch, so the hand-off
carries everything it needs. Never write a `HANDOFF` file to the repo root: a
cold clone cannot see it.

The cap is the brief's `STOP AT` line (`start+<N>k`: a budget above the first turn's context); `.claude/hooks/context-cap.py` advises on live context against it and refuses
spawns over the hard cap; a session without a brief has no cap and hands off when the user asks or the context is
long. Before idling, write the follow-up prompts into the PR's Hand-off block. Model names and messaging routes are
host-specific; use only exposed host capabilities.

Endings by audience (steps 1–2 are shared):

- **Attended** (the user asked, or the context is long; no brief, so no cap advisory): steps 1–3, then output the
  prompt in chat in ONE code block. Add no `needs-owner` unless the user leaves the PR to the fleet.
- **Unattended owner at its cap or stuck** (skill `steward` §Lane 5; `context-cap.py` advises against the first
  `STOP AT` line of the session's brief; its number's home is dispatcher `references/orchestrator-brief.md`, Worker cap): steps 1–2, then add `needs-owner` (the one-label `gh api` recipe in skill `steward` `references/labels.md`)
  and end. No chat prompt: the takeover reads only the Hand-off
  block and the Plan; the orchestrator launches it once no live owner names the PR.
- **Orchestrator at ~700k context** (D-060) (retro 2026-11-25: one orchestrator held 594M of 1,901M cache-read tokens; #8019:
  7 of 7 rotations ran at 607–777k): write the handoff as a comment on the orchestration tracking issue or PR (open
  PRs, live sessions, decisions pending, Bryce's grants quoted with their times, held items, the full task list, the
  status-page URL the successor republishes to, and the PR sentinel's session with its watch list; dispatcher
  `references/orchestrator-brief.md` §Status page, §PR sentinel); at most 4 KB, linking the playbook mirror and Needs instead of pasting them, and naming scratch/ paths only a tracked tool writes (`node tools/ci/brief.mjs lint --routine <file>` on it and on each routine prompt; dispatcher §Durable state). Then, in order (#8019 A2, B1, B2):
  1. **Sessions.** List the lineage, not your children: save `list_sessions {mine:true}` and run
     `node tools/ci/brief.mjs lineage --sessions <file>` (every live session under ANY orchestrator in the block chain;
     `children:true` loses them at each rotation). Workers need no re-point: their briefs name the session
     `brief.mjs orchestrator` prints, which is the successor's once its block lands.
  2. **Subscriptions.** Send `WATCH #<n>` to the PR sentinel for every PR you are subscribed to, wait for its `ok`,
     THEN `unsubscribe_pr_activity`; list them as the block's `watch:`.
  3. **Depth.** `lineage: <n>/8` is a session's depth in its `create_session` chain (a root Bryce started is 0; a
     successor writes its predecessor's plus one). At 6 or more in your own block (`brief.mjs orchestrator` prints the
     `needs:` line), do NOT `create_session`: post that line on the Needs comment and the status page and keep working
     until Bryce starts a fresh root from claude.ai (at 8 the platform refuses `create_session`, `create_trigger` and
     `send_later`).
  4. **Successor.** Otherwise launch it with `create_session` into the `orchestrator` role's environment
     (`node tools/ci/brief.mjs role orchestrator` prints its id; permission_mode `auto`); its prompt links the comment
     and carries the line `STOP AT: 700k`, so `context-cap.py` advises it at 700k. Then stop.

  No chat prompt. The successor's FIRST act is its rotation record: ONE fenced block on the same issue, the role and
  never an id, which the FULL routine's reaper and `brief.mjs orchestrator` read (`tools/ci/lib/roles.mjs`); until it
  lands, workers still resolve to the predecessor. It writes `triggers: none` there, then reads the comment, rebuilds
  the task list before acting, re-creates the two standing routines, disables the predecessor's (dispatcher
  `references/orchestrator-brief.md` §Standing routines) and posts the block again with their ids:

  ```orchestrator
  session: session_01ExampleSuccessor
  account: brycejmurrin
  env-role: orchestrator
  triggers: trig_01ExampleFull, trig_01ExampleLight
  lineage: 3/8
  watch: #7971, #7958
  predecessor: session_01ExamplePredecessor
  at: 2026-11-27T07:00:00Z
  ```

  The successor's first act is `node tools/ci/orch-restore.mjs` (its scratch/orch/ from GitHub), never a hand rebuild.
  **The predecessor ends within 10 minutes of that block's `at:`** (#8019 D3; predecessors stayed 6–86 min forwarding
  stray SHIP/OPEN lines): it forwards to the successor only what arrives in that window, each message verbatim as
  `FWD <sender>: <text>` to the session `node tools/ci/brief.mjs send orchestrator "<text>"` resolves (the successor, not it,
  disables its routines), then archives itself (`archive_session` on its own id); a predecessor still live at the successor's first FULL cycle is
  archived by the successor, its unread messages forwarded first.
- **Quota wall** (a usage-limit warning or a 429 `usage_limit_reached`; six workers died on one at 2026-11-18
  22:32–23:37Z and two lost uncommitted work, #5844): do step 1 and refresh the Hand-off block NOW, before the
  next call, then end without arming a check-in; every wake re-hits the wall. Long waits: AGENTS.md rule 12.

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
3. **The prompt**, in this order:
   - repo `brycejmurrin/f1-game`, branch, pushed head sha, PR number and URL
   - first: ADOPT the PR (skill `steward` §Lane 3): comment `adopts PR #<n> — <host>:<session id>`,
     remove `needs-owner` if set (the one-label `gh api` recipe in skill `steward` `references/labels.md`; an
     orchestrator-launched owner may already have done this), set `owner:` in the Hand-off block
   - Goal in one sentence; Plan: the done / now / next items from the PR body
   - what is not run, unverified or red, with the exact command to reproduce
   - accessible evidence links; ignored `artifacts/` or `scratch/` paths are
     local to the old workspace unless separately transferred or published. Read back the updated PR body;
     a successful update records the hand-off, but does not prove a successor was launched or acknowledged it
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
4. Under ~25 lines. Link the PR for detail instead of pasting it. The PR body's
   Hand-off block is the one hand-off a lane leaves behind.

A hunt or survey session ends one way: skill `steward` `references/labels.md` §Hunt and survey output (issues, never a docs PR).
