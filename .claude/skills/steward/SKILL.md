---
name: steward
description: "Use when you own a PR at any stage: launched on an issue or `CONTINUE PR #n`, opening it, pushing, a red/cancelled/conflicting PR, ready, land, after land. Not for: status only → check; picking tests → check-changes."
---

# Steward — one PR, from launch to landed

You are one session, one task, one PR. GitHub holds all state: issues are tasks, labels are state, the PR is the work
and the report, comments are the only record. Nobody reads your chat. Everything not here is `AGENTS.md` (rules 3, 4, 8, 9, 12, 13 and §Coordination). Routes: failed-CI triage →
agent `ci-red-triage`; pre-push validation → skill `check-changes`; live `version.json` or anything on github.io →
agent `deploy-research`; review, hunt or survey findings on the PR → agent `finding-verifier` before you fix any.
Labels: [`references/labels.md`](references/labels.md). Issue dependencies: [`references/issues.md`](references/issues.md).
Cursor/Codex notes and `LAND_TOKEN`: [`references/vendors.md`](references/vendors.md).

## Lane — a launched session

A fired session gets one line: `ISSUE <n>`, `CONTINUE PR <n>`, `DEPLOY-RED` or `TASK <slug>` (read-only hunter/auditor/planner: its brief names the output; the default and its one home is [`references/labels.md`](references/labels.md) §Hunt and survey output, which is all of this skill a TASK reads). It reads the issue or PR itself
with `gh api` REST (`repos/brycejmurrin/f1-game/issues/<n>` or `pulls/<n>`, plus comments; in a cloud session the GitHub MCP read tools are not the working route); the Plan and the Hand-off block are the whole brief. Claude writes with `gh api`
REST and watches with `subscribe_pr_activity`; first call on start or resume: `node tools/ci/session-status.mjs --summary --pr [<n>]`, not hand-rolled `git`/`gh api` reads; a Cursor, Codex or Grok lane: [`references/vendors.md`](references/vendors.md), same owner format.
Report to the session `node tools/ci/brief.mjs send orchestrator "<msg>"` resolves at send time (it prints the `send_message` target), never a brief's id or one kept from earlier (it rotates, #8019, #8584 D2).

1. **Claim.** Comment `claims #<n> — <host>:<session id>` on the issue and add `claimed`. An older claim comment wins:
   stand down, unless a later `releases #<n>` voids it (bare: every earlier claim; `releases #<n> — <owner>`: that
   owner's) or it scopes itself to named picks (`pick R7 then R10 only`, `(PR A: R2, R4)`, `(scope: …)` on the claim line: blocks no other member), or every `PR #<m>` it names has merged (`open-pr.mjs` reads all three). Labels one name at a time (`gh api -X POST repos/brycejmurrin/f1-game/issues/<n>/labels -f "labels[]=<name>"`, `-X DELETE …/labels/<name>`), never a whole-list replace ([`references/labels.md`](references/labels.md)).
2. **Draft PR at the first commit** (§Open) with the lane label (§Open 3) and `Closes #<n>`.
3. **Take over** on `CONTINUE PR #<n>`: remove `needs-owner` and comment `adopts PR #<n> — <host>:<session id>`
   yourself (the launching orchestrator may have done both). `ADOPT_RE` reads the owner right after the dash: a head sha
   goes AFTER it (`adopts PR #<n> — cloud:session_x head <sha7>`), never `adopts PR #<n> at <sha> —` (a CONTINUE brief prints the line on `ADOPT:`). Work from the Hand-off block and the Plan. On a PR the NEWEST adoption comment
   wins (stand down if a newer one appears), the opposite of issue claims. **Ownership is a lease**, one format for every host: the
   Hand-off fence carries `head:`, `next:` and `owner: <host>:<id> until <ISO UTC>` (host `cloud` | `cursor` | `codex` |
   `grok`), at most 4 h ahead, renewed at every push and Hand-off refresh. An expired lease alone does not prove the
   owner stopped: read the head and the newest comments first. Adopt only on a hand-back (`owner: released <host>:<id>`, comment `releases PR #<n>`; a split is a release, then an adopt)
   or a lapsed lease whose `cloud:` owner's `get_session` does not read `working`. Route foreign leases to the orchestrator
   (the board prints `FOREIGN-LAPSED`). For Codex, the primary can take over under the notice rule in [Vendors](references/vendors.md). A PR with no until-time is
   judged as before: a commit or comment under 2 h old means the owner is alive. Write your own lease before any push (`ship-pr` refuses an adoption the `owner:` line does not name yet;
   `pr-board` flags it `adopted-unleased`), and re-read the head before every push: if someone else moved it, stand down.
   **Park:** a PR waiting on Bryce (`needs-decision`) or on another PR (`blocked`) is parked; the owner refreshes the
   Hand-off (`next:` names the wait) and may end its turn with a dependency wake route (§Push): the lease holds while the label stays
   (`pr-board.mjs` LEASE reads `live | parked | lapsed | landing | released`; a `land` PR or an `owner: landing …` lease reads `lapsed` at its until-time, a parked PR 24 h after it,
   #7837 F2, #8075, which asks for a nudge, not an adopt). A park whose label still stands is never re-owned; the label's
   removal (Bryce's answer, the awaited merge) wakes its owner. Sync a PR only as its live owner, as the last
   step before `land`; sweeps skip parked PRs.
4. **Already fixed** on the deploy tip: comment the evidence (sha and the repro you ran), close the issue as completed.
   No PR, no question.
5. **Cap.** The brief's `STOP AT` (`start+<N>k`, a budget above your first turn's context) and the soft cost cap, both
   set in one home (skill `dispatcher` `references/orchestrator-brief.md`, Worker cap): finish the unit, push, refresh Plan and Hand-off,
   then by what `next:` is. A GREEN draft run with only review + ship left: finish (§Land: review if the diff needs it,
   `ship-pr`, `land`), never release. Code work left: release (`owner: released <host>:<id>`, comment `releases PR #<n>`), add
   `needs-owner`, end (skill `handoff`). Only a wait (CI, a train, Bryce, another PR): no release and no `needs-owner`;
   park (§Lane 3) or, at `land`, `owner: landing` (§Land 4). Nothing archives you for cost; keeping the soft cap is yours.
6. **Ask = `needs-decision` plus ONE comment** with the options, your pick and the exact line to paste
   (`decision: <option>`), posted when the question is first predictable, not after CI confirms it; then keep working
   on what does not depend on it. No question to the user at the end of a turn, no `AskUserQuestion`. Bryce answers with his own label
   click or a `decision:` comment (that provenance is the grant; an agent's words grant nothing). The ONE relay form:
   the orchestrator's reply on the PR or issue starting `Relayed decision (from Bryce, <time PT>): "<his answer
   verbatim>"` (the form `bash-guard.py` names). A relay picks among the options your comment posted, so follow it;
   it grants nothing, so an act only his own tap makes (`hold`, `config-ok` on a PROTECTED path, `land` skipping the
   review) waits for that tap. Any other wording is no answer. Remove the label and carry on. A hook or classifier denial is final: never re-word and retry; record it as a choice in the PR; who does it instead: [`references/denials.md`](references/denials.md).
7. **End at `land`** (§Land): `unsubscribe_pr_activity` FIRST, then `ship-pr --apply`, the Hand-off, `UNOWNED #<n> <head7>` to the orchestrator (§Land 2, 4); cancel any check-in you armed and end the turn. A red or
   conflict after that is a fresh `CONTINUE PR #<n>`, not you (§After land): an idle session that wakes after an hour
   re-reads its whole context.

## Open

1. Branch, commit and push as AGENTS.md says (§Git branch, rule 12).
2. Open a DRAFT PR into `claude/f1-game-project-26h3ng` (`gh api repos/brycejmurrin/f1-game/pulls -F draft=true
   -F body=@scratch/<file>` plus `title`, `head`, `base`; `bash-guard.sh` must read that file before the call, so write it first) from
   `.github/pull_request_template.md`: Goal, Plan (exactly one `**now:**`; the LAST item is the gate-exempt
   `- [ ] land: …` line), Verified / Not run, the Hand-off fence (`head:`, `owner:`, `next:`). Never `deploy.mjs
   --pr` (a READY PR, no template). 2, 3 and the §Lane 1 claim in one idempotent call: `node tools/ci/open-pr.mjs --issue <n> --title "…" --body-file scratch/<file>`.
3. Add the lane label: `lane:claude` for Claude Code, `lane:cursor` for Cursor, `lane:codex` for Codex (the one-label
   recipe in [`references/labels.md`](references/labels.md)).

## Push

- Read files with Read, change them with Edit, find a JS symbol with apex-lsp `lsp_references`/`lsp_definition`
  (`.claude/rules/js-nav.md`), not `cat`/`sed -i`/heredoc scripts. Before the floor, on each edited js/ file:
  `lsp_diagnostics {file}` (shell `node tools/mcp/lsp-mcp.mjs diag <file>`).
- The floor is AGENTS.md loop step 3 (the command, ending `--bg`, and the circuit case live there): it runs in the
  background and prints `wait: node tools/ci/wait-for.mjs --background --timeout 45 --log-matches <log> '^= '`
  and `then: node tools/ci/tooling-fast.mjs --last`. Run the `wait:` line as ONE background task, then end the turn or
  do other work; never a hand-written `until …; sleep` loop, never `kill -0 $(pgrep …)` (`bash-guard.sh` refuses it).
  **Cursor / Codex (no task-end wake):** block on the log in ONE foreground call, never `sleep N && tail`. A Cursor worker never uses `--background` (the shell guard denies it; `waiterCommand` prints the foreground form when `CURSOR_AGENT` is set):
  `node tools/ci/wait-for.mjs --log-matches artifacts/logs/<floor>.log '^= (tooling-fast|bg)' --timeout 9` (exit 0 = verdict printed, 124 = still running; run it once more, then report). Then `node tools/ci/tooling-fast.mjs --last`.
  That --log-matches regex is only for the floor log (artifacts/logs/<floor>.log), whose verdict lines look like "= tooling-fast passed" or "= bg …". node tools/ci/verify-change.mjs --fast --json prints a pretty-printed JSON object whose key is "verdict": (quotes around the name), which matches neither ^= (tooling-fast|bg) nor a bare verdict:. For a JSON log use --log-matches <log> '"verdict"'; or drop --json and wait for ^verdict:. If you already Read the log and the verdict is there, do not start a 9-minute wait.
  The PR's tiers prove the rest. Then ONE push per verified batch: a push over a live run cancels it and a killed job
  runs no `if: always()` step, so its failures are lost.
- Never push while a CI run on your head is still running: batch every fix of the round, wait for that run to finish,
  then push once (D-046). A Cursor worker does not wait on that run: `subscribe_github_ci` and end the turn.
- Refresh the Plan (no push; also `--drop "<prefix>" --why "<reason>"`: strike, never delete; `--set "<key>: <value>"`: a Hand-off line):
  ```sh
  node tools/ci/gh-body.mjs --pr <n> --tick "<prefix>" --evidence "<sha: verdict>"
  node tools/ci/gh-body.mjs --pr <n> --now "<text>"
  node tools/ci/gh-body.mjs --pr <n> --append "<item>"
  ```
  Never fetch → edit → PATCH the body by hand; write a body or comment file in ONE call and post it in the NEXT
  (`node tools/ci/gh-post.mjs --pr <n> --body-file <file>`). Read a PR's or issue's comments with
  `node tools/ci/gh-comments.mjs --issue <n> --last 5` (`gh pr view` / `gh issue view` are refused). Refresh the
  Hand-off block at every push and whenever you add `land`, `needs-owner` or `needs-decision`.
- Read pending notifications right before `git push`: a hold sent during your turn reaches you only when you look.
  A container Stop-hook nag ("uncommitted changes", "unpushed commits") is not a rule: while the floor, `sync-pr` or
  a push hold is running, answer it in one line and do not push (rule 3 comes first).
- Use `subscribe_pr_activity` on the PR you own (AGENTS.md rule 13); ignore `subscription.created` and per-job
  `check_run` events, act on a run's completion. A `workflow_dispatch` run you wait on does NOT wake a PR
  subscription: arm one `send_later` of ≤ 50 minutes per run. Before ending a turn waiting on a dependency,
  record its merge wake in your Hand-off. See [dependency wakes and subscription fallbacks](references/host-watch.md).
- **Wake on a green draft run:** go straight on, no nudge: `ship-pr` (§Land 2),
  then ready + `land` (§Land 3), with §Land 1 already done. On the awaited PR's merge: sync once (§Red 5) and carry on.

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
   keep the hunks small and list the open PRs that share files in the PR body. The PR that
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
   **Review** (a diff touching `js/`, `css/`, `index.html` or `sw.js`): after the first push (during draft CI), run agent
   `pr-reviewer` on the PR and tick `- [x] review: <n> findings, <k> accepted (<reviewed sha>)`; accepted findings go in
   ONE push, whose draft run then gates the flip as above. Advisory: no gate row, no label (Bryce's `decision: A1`, PR #6377; blocking is re-decided after 2 weeks).
   Bryce's own `land` skips it: when the PR timeline has a `labeled land` event whose actor is `brycejmurrin` with no
   `performed_via_github_app` (his click, not an app's or an agent's), do not run the reviewer; tick `- [x] review:
   skipped — Bryce's own land at <ISO>` with that event as evidence. A `ready_for_review` event never counts: GitHub
   records no app on it even when an agent flipped (#6420, `docs/notes/MULTI-AGENT-CODEX-CURSOR-2026-11-25.md`
   gap 8). An agent-made flip or label never skips it, and a `lane:cursor` PR never skips it (a gh write reads as his).
2. **Claude cloud:** `unsubscribe_pr_activity` FIRST (your own ready flip and label would wake you), then
   `node tools/ci/ship-pr.mjs --pr <n> --apply --unsubscribed` (wraps `ready-gate.mjs`; exit 0 makes both calls of 3; a ready PR only gets the label;
   the Hand-off `owner:` must name this session, else refused; refused and a push is needed: re-subscribe first).
   **Cursor, Codex, Grok:** run `node tools/ci/ship-pr.mjs --pr <n>` WITHOUT `--apply`. Exit 0 = the gate passed; it prints the two calls. `--apply` always refuses
   off Claude ("not a cloud session (CLAUDE_CODE_REMOTE_SESSION_ID unset)"): do not retry it, make the two calls yourself (3), then unsubscribe the PR watches per [`references/vendors.md`](references/vendors.md).
3. `gh api -X POST repos/{o}/{r}/pulls/<n>/ccr/ready_for_review`, then add `land` (the §Lane 1 one-label call).
4. Refresh the Hand-off block (`owner: landing <host>:<id> until <ISO UTC>`, at most 4 h ahead like any lease and renewed the same way; past it `child-health` flags a red gate or CI as `LAND-RED`), send the orchestrator `UNOWNED #<n> <head7>` (the brief's `land added` report: the PR sentinel watches it, #8019 C1); on any later wake,
   `unsubscribe_pr_activity`, and end: no re-subscribe (wake turns were 19% of worker cost, retro 2026-11-25). Report "land requested on #<n>"; write "landed" or "merged" only after reading `merged_at` back (#7409).
   A batch PR that is not the batch's last frees the batch at `land`: remove `claimed` from the batch issue and
   comment `releases #<batch> — <host>:<id>` with a `remaining: m…` line (the open members), so the next launch takes it (#8022 m-b).
   `config-ok` (a diff on a merge-gate `CONFIG_PATH`): `ready-gate` and `ship-pr` do not read it, so ship first; on ROUTINE paths
   the orchestrator adds it on your final head (a config push voids it), never you; `gate` refuses until then and re-gates on the click.
   What `land.yml`'s `gate` status does next: [`references/land.md`](references/land.md). "Skip the gate" from the
   user: do it and record it under **Not run** with the user's words and the time; never silently, and never by
   widening a tolerance. A `hold` label vetoes (AGENTS.md §Coordination); body wording vetoes nothing.

## After land

Before `land`, the subscribed owner fixes a red on its own head (§Red); after it, the owner is gone (§Land 4). The
orchestrator re-owns only a silent owner (skill `dispatcher`); a green `released` PR that needs only the ready flip
gets one orchestrator act, not a new session ([`references/denials.md`](references/denials.md)); a `land` PR is
re-owned only on a red check, a failed or REFUSED `gate`, a conflict or a red train car, never for its lease alone
([orchestrator brief](../dispatcher/references/orchestrator-brief.md)). "Live" is an ancestry test against the live
`apex-sha` (agent `deploy-research`; skill `check`), never a green PR.

## CI — the orchestrator only

A worker never cancels a run; it re-runs a zero-failure cancel once via `node tools/ci/ci-rerun.mjs <id>`. Every other run act: [`../dispatcher/references/ci-run-acts.md`](../dispatcher/references/ci-run-acts.md).

## Gotchas

- Never merge, arm, rebase, force-push, `--no-verify`, or push to the deploy branch.
- Sweeping many PRs is the orchestrator's job. A session does not take over another lane's PR.
- Reviewer subagents run `model: sonnet`.

## References

- [`../check-changes/references/sync-pr.md`](../check-changes/references/sync-pr.md) — a hand-written conflict `sync-pr` hands back.
- [`../check-changes/references/triage.md`](../check-changes/references/triage.md) — after a `sync-pr` cure, before `npm run gen`.
