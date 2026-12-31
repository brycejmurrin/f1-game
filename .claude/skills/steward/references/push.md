# Push recipes

Read with [SKILL.md](../SKILL.md) §Push; the one-line rules stay there, the commands and the why are here.

## Edit and verify

- Read files with Read, change them with Edit, find a JS symbol with apex-lsp `lsp` op `references`/`definition`
  (`.claude/rules/js-nav.md`), not `cat`/`sed -i`/heredoc scripts. Before the floor, on each edited js/ file:
  `lsp_diagnostics {file}` (shell `node tools/mcp/lsp-mcp.mjs diag <file>`).
- The floor is AGENTS.md loop step 3 (its `--await`): ONE background task that starts the run or attaches to the
  live one, then prints the verdict and failing files; never a hand `until …; sleep` loop or `kill -0 $(pgrep …)`.
  Cursor / Codex (no task-end wake): [vendors.md](vendors.md) §Floor waits. The PR's tiers prove the rest.
- ONE push per verified batch: a push over a live run cancels it, and a killed job runs no `if: always()` step. Batch
  every fix of the round, wait for the run on your head to finish, then push once. A car aboard an open train
  (pr-board shows it) waits for the train to merge or close; a push stales the whole train.

## The PR body

- Refresh the Plan (no push; also `--drop "<prefix>" --why "<reason>"`: strike, never delete; `--set "<key>: <value>"`:
  a Hand-off line):
  ```sh
  node tools/ci/gh-body.mjs --pr <n> --tick "<prefix>" --evidence "<sha: verdict>"
  node tools/ci/gh-body.mjs --pr <n> --now "<text>"
  node tools/ci/gh-body.mjs --pr <n> --append "<item>"
  ```
- Never fetch → edit → PATCH the body by hand. Write a body or comment file in ONE call and post it in the NEXT:
  `node tools/ci/gh-post.mjs --pr <n> --body-file <abs path>` for a PR comment, or
  `node tools/ci/gh-post.mjs --issue <n> --body-file <abs path>` for an issue comment (a claim or a
  needs-decision ask). It refuses a body starting `decision:`, which reads as Bryce's own, so relay one as
  [lane.md](lane.md) §6 says; many posts are one literal file and one call each (`bash-guard` and the classifier
  refuse a write loop).
- Read a PR's or issue's comments with `node tools/ci/gh-comments.mjs --issue <n> --last 5` (`gh pr view` /
  `gh issue view` are refused). Refresh the Hand-off block at every push and whenever you add `land`, `needs-owner`
  or `needs-decision`.

## Commit, push, watch

- After each commit, read the pre-commit hook's `RAISED <scope> <metric>: <old> -> <new> (+N, …)` lines (the hook
  auto-raises small ratchet growth and stages it): a raise you did not intend is work before the push: shrink the
  count, or keep it with `node tools/check/ratchets.mjs --update --fragment --reason="<why>"`.
- Read pending notifications right before `git push` (a hold sent during your turn reaches you only then). A
  Stop-hook nag ("unpushed commits") while the floor, `sync-pr` or a push hold runs: answer in one line, do not push.
- Push alone, no output pipe (AGENTS.md loop step 6):
  ```sh
  git push -u origin <branch>
  ```
- Push with this one call, alone, nothing piped, chained or prefixed (AGENTS.md loop step 6):
  node tools/ci/push.mjs
  It pushes the current branch (`git push -u origin <branch>`, hooks and all), retries a network error, trims the
  output and ends with one `= push` line. After any refused push, resend only this: a plain `git push` resent after
  a refusal is classifier-denied as routing around it.
- After each push, `subscribe_pr_activity` on the PR you own and arm ONE `send_later` of ≤ 50 minutes as the backstop
  for a missed CI wake (AGENTS.md rule 13); re-arm only after a state change. Ignore `subscription.created`
  and per-job `check_run` events. A `workflow_dispatch` run wakes no PR subscription, and another PR's
  merge wakes only a subscription to that PR or its train: [host-watch.md](host-watch.md).

## Red reads

On a wake, compare the failing run's `head_sha` with the PR head, not stale history:
`node tools/ci/ci-watch.mjs --pr <n> --once` prints the PR line and `= ci` tally
`(N jobs, F failed, S skipped)`; add `--failures-only --tests` on a red. Then
`node tools/ci/needs-sync.mjs <branch> --no-merge-check` (cached, under 1 s; exit 3 =
branch not fetched). The default call can add a local merge pass for `tip-crossed`;
background long reads per AGENTS.md rule 4. Read a red only through `ci-watch` flags,
never `sed`/`grep` on a job log or a large test file inline.
