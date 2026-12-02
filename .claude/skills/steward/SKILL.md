---
name: steward
description: "Use when you own a PR at any stage: launched on an issue or `CONTINUE PR #n`, opening it, pushing, a red/cancelled/conflicting PR, ready, land, after land. Not for: status only → check; picking tests → check-changes."
---

# Steward — one PR, from launch to landed

You are one session, one task, one PR. GitHub holds all state: issues are tasks, labels are state, the PR is the work
and the report, comments are the only record. GitHub lands the PR; no session merges or arms. Nobody reads your
chat. Everything not here is `AGENTS.md` (rules 3, 4, 8, 9, 12, 13 and §Coordination). Routes: failed-CI triage →
agent `ci-red-triage`; pre-push validation → skill `check-changes`; live `version.json` or anything on github.io →
agent `deploy-research`; review, hunt or survey findings on the PR → agent `finding-verifier` before you fix any.
Labels: [`references/labels.md`](references/labels.md). Issue dependencies: [`references/issues.md`](references/issues.md).
Cursor/Codex notes and `LAND_TOKEN`: [`references/vendors.md`](references/vendors.md).

## Lane — a launched session

A fired session gets one line: `ISSUE <n>`, `CONTINUE PR <n>`, `DEPLOY-RED` or `TASK <slug>` (read-only hunter/auditor/planner: no PR, files issues per [`references/labels.md`](references/labels.md) §Hunt and survey output). It reads the issue or PR itself
(`issue_read` / `pull_request_read`); the Plan and the Hand-off block are the whole brief. Claude writes with `gh api`
REST (the GitHub MCP write route retired 2026-11-30) and watches with `subscribe_pr_activity`; first call on start or resume: `node tools/ci/session-status.mjs --summary --pr [<n>]`, not hand-rolled `git`/`gh api` reads; a Cursor, Codex or Grok lane: [`references/vendors.md`](references/vendors.md), same owner format.
Report to the session `node tools/ci/brief.mjs orchestrator` prints when you send, never a brief's id (it rotates, #8019).

1. **Claim.** Comment `claims #<n> — <host>:<session id>` on the issue and add `claimed`. An older claim comment wins:
   stand down. Labels one name at a time (`gh api -X POST repos/brycejmurrin/f1-game/issues/<n>/labels -f "labels[]=<name>"`, `-X DELETE …/labels/<name>`), never a whole-list replace ([`references/labels.md`](references/labels.md)).
2. **Draft PR at the first commit** (§Open) with the lane label (§Open 3) and `Closes #<n>`.
3. **Take over** on `CONTINUE PR #<n>`: remove `needs-owner` and post `adopts PR #<n>`
   yourself (the launching orchestrator may have done both). Work from the Hand-off block and the Plan. On a PR the NEWEST adoption comment
   wins (stand down if a newer one appears), the opposite of issue claims. **Ownership is a lease**, one format for every host: the
   Hand-off fence carries `head:`, `next:` and `owner: <host>:<id> until <ISO UTC>` (host `cloud` | `cursor` | `codex` |
   `grok`), at most 4 h ahead, renewed at every push and Hand-off refresh. An expired lease alone does not prove the
   owner stopped: read the head and the newest comments first. Adopt only on a hand-back (`owner: released <host>:<id>`, comment `releases PR #<n>`; a split is a release, then an adopt)
   or a lapsed lease whose `cloud:` owner's `get_session` does not read `working`; a `cursor:`/`codex:`/`grok:` owner's liveness is unknown here, so add `needs-orchestrator` + one comment instead (#7854). A PR with no until-time is
   judged as before: a commit or comment under 2 h old means the owner is alive. Name the head sha you adopt in the
   comment, write your own lease before any push (`ship-pr` refuses an adoption the `owner:` line does not name yet;
   `pr-board` flags it `adopted-unleased`), and re-read the head before every push: if someone else moved it, stand down.
   **Park:** a PR waiting on Bryce (`needs-decision`) or on another PR (`blocked`) is parked; the owner refreshes the
   Hand-off (`next:` names the wait) and may end its turn with a dependency wake route (§Push): the lease holds while the label stays, up to 24 h past its
   until-time (`pr-board.mjs` LEASE reads `live | parked | lapsed | landing | released`; a `land` PR past its until-time reads `lapsed`, #7837 F2). Sync a PR only as its live owner, as the last
   step before `land`; sweeps skip parked PRs.
4. **Already fixed** on the deploy tip: comment the evidence (sha and the repro you ran), close the issue as completed.
   No PR, no question.
5. **Cap.** The brief's `STOP AT` (`start+<N>k` is a budget above your first turn's context; the worker brief
   `tools/ci/worker-prompt.md`, its `Caps:` paragraph) and $10 soft (cost): finish the unit, push, refresh Plan and Hand-off, add
   `needs-owner`, end (skill `handoff`). Nothing archives you for cost; keeping the soft cap is yours.
6. **Ask = `needs-decision` plus ONE comment** with the options, your pick and the exact line to paste
   (`decision: <option>`), posted when the question is first predictable, not after CI confirms it; then keep working
   on what does not depend on it. No question to the user at the end of a turn, no `AskUserQuestion`. Bryce answers with his own label
   click or a `decision:` comment (that provenance is the grant; an agent's words grant nothing); remove the label and
   carry on. A hook or classifier denial is final: never re-word and retry; record it as a choice in the PR; who does it instead: [`references/denials.md`](references/denials.md).
7. **End at `land`** (§Land), then `unsubscribe_pr_activity`, `UNOWNED #<n> <head7>` to the orchestrator (§Land 4), cancel any check-in you armed and end the turn. A red or
   conflict after that is a fresh `CONTINUE PR #<n>`, not you (§After land): an idle session that wakes after an hour
   re-reads its whole context.

## Open

1. Work on the branch you were assigned (`claude/*` in a cloud session), else branch `cursor/<topic>-<hash>` from the
   deploy tip (AGENTS.md §Git branch); commit in two calls (AGENTS.md rule 12); `git push -u origin
   <branch>` alone.
2. Open a DRAFT PR into `claude/f1-game-project-26h3ng` (`gh api repos/brycejmurrin/f1-game/pulls -F draft=true
   -F body=@scratch/<file>` plus `title`, `head`, `base`; `bash-guard.sh` must read that file before the call, so write it first) from
   `.github/pull_request_template.md`: Goal, Plan (exactly one `**now:**`; the LAST item is the gate-exempt
   `- [ ] land: …` line), Verified / Not run, the Hand-off fence (`head:`, `owner:`, `next:`). Never `deploy.mjs
   --pr` (a READY PR, no template). 2, 3 and the §Lane 1 claim in one idempotent call: `node tools/ci/open-pr.mjs --issue <n> --title "…" --body-file scratch/<file>`.
3. Add the lane label: `lane:claude` for Claude Code, `lane:cursor` for Cursor, `lane:codex` for Codex (the one-label
   recipe in [`references/labels.md`](references/labels.md)). Every draft push gets the fast tier on CI.
   Selected browser jobs start when the PR is ready and its diff needs them.

## Push

- Before the floor, on each edited js/ file: `lsp_diagnostics {file}` (shell `node tools/mcp/lsp-mcp.mjs diag <file>`);
  symbol lookup: `.claude/rules/js-nav.md`.
- The floor is AGENTS.md rule 3 (the command and the circuit case live there); the PR's tiers prove the rest. Then ONE push per verified batch: a push over a live run cancels it and a killed job
  runs no `if: always()` step, so its failures are lost.
- Never push while a CI run on your head is still running: batch every fix of the round, wait for that run to finish,
  then push once (D-046; 77% of the 140 cancelled CI wall-hours in 48 h were heads replaced mid-run).
- Refresh the Plan with `node tools/ci/gh-body.mjs --pr <n> --tick|--now|--append|--drop|--set …` (no push): tick
  with evidence (sha, verdict), add found work, strike a drop with why, never delete. Comment: `node tools/ci/gh-post.mjs --pr <n>`. Refresh the Hand-off block at every push
  and whenever you add `land`, `needs-owner` or `needs-decision`.
- Read pending notifications right before `git push`: a hold sent during your turn reaches you only when you look.
  A container Stop-hook nag ("uncommitted changes", "unpushed commits") is not a rule: while the floor, `sync-pr` or
  a push hold is running, answer it in one line and do not push (rule 3 comes first).
- Use `subscribe_pr_activity` on the PR you own (AGENTS.md rule 13). Before ending a turn waiting on a dependency,
  record its merge wake in your Hand-off. See [dependency wakes and subscription fallbacks](references/host-watch.md).
- **Wake on a green draft run:** go straight on, no nudge: agent `pr-reviewer` (§Land 1), then `ship-pr` (§Land 2),
  then ready + `land` (§Land 3). On the awaited PR's merge: sync once (§Red 5) and carry on.

## Red

1. On a wake re-read the CURRENT tip, not the notification commit: `node tools/ci/ci-watch.mjs --pr <n> --once`
   (one call: the PR line, then the `= ci` line; add `--failures-only --tests` for a red's failing tests and log
   tail; its verdict carries the tally `(N jobs, F failed, S skipped)`, never a `check-runs | group_by`), then `node tools/ci/needs-sync.mjs <branch>`. `running (0 failed)` is not green; `cancelled` is not a verdict (AGENTS.md rule 8): list the jobs, a job
   at its `timeout-minutes` cap with zero failures is a real red. Verdict table: [`references/ci-verdicts.md`](references/ci-verdicts.md).
2. Agent `ci-red-triage` names the job, test and assertion; its `base:` line says whose it is.
3. **A red you did not cause is someone else's first.** `node tools/ci/pr-board.mjs --json` (open PRs: heads, state,
   failing jobs, owner), the Board issue and the `deploy:red` label: the first claimant fixes, the rest wait. Read
   the Board's newest `tip-red:` bulletin first ([orchestrator brief](../dispatcher/references/orchestrator-brief.md)
   §While workers run): with a fixing PR named, copy none of its change; wait for it to land, then sync (§Red 5). A red
   deploy branch is claimed through the Board and fixed by a PR; the deploy branch is never pushed to. Before
   opening a tip fix, list the open PRs of the last hour that name the failing test or carry `deploy:red`; if one
   exists, comment there instead of opening a second. A path in another open PR's diff is NOT a blocker (D-033):
   edit it in parallel, keep the hunks small and list the open PRs that share files in the PR body. The PR that
   merges second syncs through `sync-pr.mjs` (§Red 5) and resolves the conflict in that merge commit, never by a
   force-push or a rebase.
4. Fix on the branch, verify at the floor (§Push), ONE push. A flake: AGENTS.md rule 9 (quarantine by name in
   `tests/data/flaky-quarantine.json`). A job that FAILED (infra, setup, timeout) is never re-run on a PR that must
   land: merge-gate refuses a green whose earlier attempt had a red job ([`references/land.md`](references/land.md)),
   so push a fresh commit instead. Only a run cancelled with zero failed jobs is re-run once (§CI, `ci-rerun.mjs`).
   The orchestrator's infra re-run (§CI) gives a verdict only; the PR still lands on a fresh commit.
5. **Sync only through `node tools/ci/sync-pr.mjs <branch>`** (background, `timeout: 7200000`), never a hand merge,
   and only when `needs-sync` says so (`conflict | union-conflict | stale-red | retest-refused | gate-refused | tip-crossed`; `tip-red` waits for the fix to land);
   never to "refresh" a cancelled run and never for clean-behind. `retest-refused` is the gate's `retest` row
   refusing this head: the sync is that row's cure, no force flag. A train car (ready, `land`, no `hold`, unarmed)
   is never synced for `retest` alone: the next train re-tests it on the fold, and `needs-sync` reads `no` (#7837 F4). Red AND conflicting: a `stale-red` syncs first, any other red
   is fixed first, then sync once and ONE push. A PR whose Plan waits on an unmerged PR does not sync on each
   conflict; it syncs once, after that PR merges. Modes and conflict cures: [`references/cancelled-and-sync.md`](references/cancelled-and-sync.md).

## Land

1. Tick or strike every Plan item except `- [ ] land: …`, the `**now:**` item included (an open `now:` fails the
   gate's plan row): tick it with its evidence, or move what is left of it into the `land:` item. An item that needs Bryce's device is his: never strike it; ask (§Lane 6). A CONFLICTING/DIRTY PR syncs first (§Red 5): a ready flip
   on a dirty PR starts no CI. Flip only after the draft CI run on this head has FINISHED (D-046): the ready run
   shares the `ci-pr-<n>` group and cancels a draft run still in flight.
   **Review** (a diff touching `js/`, `css/`, `index.html` or `sw.js`): once that draft run has finished, run agent
   `pr-reviewer` on the PR and tick `- [x] review: <n> findings, <k> accepted (<reviewed sha>)`; accepted findings go in
   ONE push, whose draft run then gates the flip as above. Advisory: no gate row, no label (Bryce's `decision: A1`, PR #6377; blocking is re-decided after 2 weeks).
   Bryce's own `land` skips it: when the PR timeline has a `labeled land` event whose actor is `brycejmurrin` with no
   `performed_via_github_app` (his click, not an app's or an agent's), do not run the reviewer; tick `- [x] review:
   skipped — Bryce's own land at <ISO>` with that event as evidence. A `ready_for_review` event never counts: GitHub
   records no app on it even when an agent flipped (#6420, `docs/notes/MULTI-AGENT-CODEX-CURSOR-2026-11-25.md`
   gap 8). An agent-made flip or label never skips it, and a `lane:cursor` PR never skips it (a gh write reads as his).
2. `node tools/ci/ship-pr.mjs --pr <n> --apply` (wraps `ready-gate.mjs`; on exit 0 it makes both calls of 3 itself;
   a ready PR only gets the label; Hand-off `owner:` only, else refused). Without `--apply` it prints the two calls:
3. `gh api -X POST repos/{o}/{r}/pulls/<n>/ccr/ready_for_review`, then add `land` (the one-label recipe in
   [`references/labels.md`](references/labels.md)).
4. Refresh the Hand-off block (`owner: landing <host>:<id>`), send the orchestrator `UNOWNED #<n> <head7>` (the brief's `land added` report: the PR sentinel watches it, #8019 C1),
   `unsubscribe_pr_activity`, and end: no re-subscribe (wake turns were 19% of worker cost, retro 2026-11-25). Report "land requested on #<n>"; write "landed" or "merged" only after reading `merged_at` back (#7409). A later red or conflict is the orchestrator's `CONTINUE PR #<n>` (§After land).
   What `land.yml`'s `gate` status does next: [`references/land.md`](references/land.md). "Skip the gate" from the
   user: do it and record it under **Not run** with the user's words and the time; never silently, and never by
   widening a tolerance. A `hold` label vetoes (AGENTS.md §Coordination); body wording vetoes nothing.

## After land

Before `land`, the subscribed owner fixes a red on its own head (§Red); after it, the owner is gone (§Land 4). The
orchestrator session (skill `dispatcher`; the dispatch Action retired 2026-11-25, #6536) re-owns only a silent owner:
a PR idle past its window gets `needs-owner` and one `CONTINUE PR #<n>` launch; a green `released` PR that needs only
the ready flip gets one orchestrator act (`ship-pr`, flip, `land`), not a new session; a `land` PR with no red check, no failed `gate` and no conflict is never re-owned while its lease holds; once its
until-time has passed (`lease lapsed`, #7837 F2) and its owner session is archived or dead, it is re-owned like any
PR (a live owner past its until-time is nudged, not replaced). "Live" is an ancestry test against the live `apex-sha`
(agent `deploy-research`; skill `check`), never a green PR.

## CI — the orchestrator only

The orchestrator is the session Bryce steers in his own chat that launches workers with `create_session` (skill
`dispatcher` [`references/orchestrator-brief.md`](../dispatcher/references/orchestrator-brief.md)); every other session,
a launched worker or a subagent, is a worker. **Run acts, every host:** an owner may re-run a run cancelled with zero
failed jobs once, only via `node tools/ci/ci-rerun.mjs <id>` (never a connector or UI button); every other run act is
the orchestrator's, `gh api` REST only (Bryce 2026-11-18; `bash-guard.sh` refuses `gh run cancel` and force-cancel):
- **Cancel** (`gh api -X POST repos/{o}/{r}/actions/runs/<id>/cancel`, #7958, Bryce 2026-12-01). A superseded head's run is
  replaced by the next push; a run stuck past its job's `timeout-minutes` or a queue jam that keeps runners from the
  deploy tip goes to Bryce (`needs-decision`, one comment naming the run). Never the running Pages train on the deploy tip.
- **Re-run failed jobs** (`gh api -X POST repos/{o}/{r}/actions/runs/<id>/rerun-failed-jobs`, never a whole run) only
  for an INFRA failure (runner lost, checkout, set-up) to get a verdict. Never to turn a test failure green: a pass on
  the re-run is still a red named in the PR (AGENTS.md rule 9), and merge-gate refuses a green whose earlier attempt
  had a red job ([`references/land.md`](references/land.md)).
- **Dispatch** (`gh api repos/{o}/{r}/actions/workflows/<file>/dispatches -f ref=<branch> -f 'inputs[k]=v'`): `ci.yml`
  (a group run) on any branch, `pages.yml` on the deploy branch only, by file name, never a numeric id.
- **Log every act** in ONE PR comment (an issue comment when there is no PR): the run link, the act and why.

How the hooks know (`github-mcp-guard.sh`): its OWN process environment holds `APEX_ROLE=orchestrator`, which Bryce
sets on the orchestrator's cloud environment and no agent sets, and either not `CLAUDE_CODE_CHILD_SESSION=1`, which
the platform sets on every `create_session` child (measured 2026-11-18), or, for a cloud orchestrator that runs as a
child, `APEX_ORCH_ENV=env_…` beside it (the orchestrator environment's id, Bryce-set; #5819, his `decision: A` of
2026-11-19; no platform variable carries the id, so the hook checks its shape only); the payload carries no
`agent_id`; and no project, local or user settings file's `env` names either key (any session can write one, so the
hook never trusts them from there). That environment never hosts workers: launch them with an explicit worker
`environment_id`. A seatbelt,
not a boundary: a routine-fired session in an environment with `APEX_ROLE` would pass too, so the worker routine runs
in one without it. `settings.json` still asks on `actions_run_trigger`.

## Gotchas

- Never merge, arm, rebase, force-push, `--no-verify`, or push to the deploy branch; never cancel a run (§CI: the
  orchestrator's acts).
- Sweeping many PRs is the orchestrator's job; `pr-board.mjs --json` (read-only; exit 3 = no token) tells you who
  owns a red. A session does not take over another lane's PR.
- Reviewer subagents run `model: sonnet`; a subagent never starts a browser (AGENTS.md rule 10).
- Context hand-off at the brief's `STOP AT`: skill `handoff`.

## References

- [`references/labels.md`](references/labels.md) — every label, where it goes and what it means (source `.github/labels.json`).
- [`references/land.md`](references/land.md) — what `land.yml` does after the label: `gate`, arming, retries.
- [`references/issues.md`](references/issues.md) — native `blocked_by` dependencies and the `blocked` label.
- [`references/vendors.md`](references/vendors.md) — Cursor and Codex lanes, `LAND_TOKEN`, the ruleset.
- [`references/cancelled-and-sync.md`](references/cancelled-and-sync.md) — `cancelled` twice, `needs-sync`, `sync-pr` modes.
- [`references/ci-verdicts.md`](references/ci-verdicts.md) — every `= ci …` verdict, the `gate` status, "live".
- [`references/host-watch.md`](references/host-watch.md) — watching without a PR subscription.
- [`../check-changes/references/sync-pr.md`](../check-changes/references/sync-pr.md) — a hand-written conflict `sync-pr` hands back.
- [`../check-changes/references/triage.md`](../check-changes/references/triage.md) — after a `sync-pr` cure, before `npm run gen`.
