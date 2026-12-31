# Reading CI after a push or a wake

Read when a CI notification or "N checks failing" banner arrives, `ci-watch` prints a verdict other than
`passed`/`failed`, or you need the `gate` status or a "live?" answer.

## Re-read the current tip

On every CI `system_notification` or native "N checks failing" banner, re-read the **current** tip, not the
notification commit (two commands):

    gh api repos/brycejmurrin/f1-game/pulls/<N> -q .head.sha   # no gh: pr-board.mjs --pr <N> (gh api REST is the route, D-063)
    node tools/ci/ci-watch.mjs --sha <that sha> --once

After every push list all check runs on the head (ready-state jobs included) and read every failed log; on red name
the exact test, assertion and lane. `deploy.mjs --train` prints the last ci/pages conclusions and the nightly rota BY
JOB (a `cancelled` run can hide a FAILED one; the rota covers the specs `select-specs` never picks).

## Verdicts

- `= ci failed` → triage → fix → push → re-subscribe (never "stale" because the notification SHA ≠ tip).
- `= ci running` → do **not** claim stale or fixed; stay subscribed; the only timer is AGENTS.md rule 13's one ≤ 50 min `send_later` backstop per push. **"0 failed"
  while running is not green.** Ending the turn on mid-run `0 failed` leaves a tip red sitting until a human acts.
- `= ci none` / `unknown` → no run observed / API evidence unavailable; neither proves a pass.
- `superseded` → follow the named current head or replacement run before concluding anything about that tree.
- `= ci blocked` → the PR conflicts, so GitHub starts no run: `sync-pr.mjs <branch>`, then push.
- `= ci none-yet` → no run 10 min after the push: read the PR's `mergeable_state` (a conflicting PR starts no run).
- `= ci cancelled-external` → someone cancelled it (not a timeout): re-run once (`ci-rerun.mjs`) or re-push.
- `= ci timeout` → the WATCH gave up, not CI: re-read with `--once`.
- Only "stale / no action" when `= ci passed` on that same `headRefOid`, or a proven draft→ready cancel with a live
  sibling still 0-failed on the same SHA.

## The `gate` status

`gate` is a COMMIT STATUS posted by `land.yml`, not a workflow run, so ci-watch never shows it. Read it with
`gh api repos/<owner>/<repo>/commits/<sha>/statuses` (the newest `context: gate`; its description and the linked
run's summary name the failing merge-gate row). On the current head with `open=ok ci=ok`, a sync cures the merge
rows: `retest=FAIL` alone makes `needs-sync` answer `retest-refused` (#5554), except on a train car (ready, `land`,
no `hold`, unarmed), where it answers `no`: the next train re-tests it on the fold (#7837 F4); `gen=FAIL` or `ratchets=FAIL`
`gate-refused` (#5832); `sync-pr` runs for both. A draft has no `gate` status: `needs-sync` runs the same merge rows
locally and answers `tip-crossed` when one fails.

## A ratchet red

`ratchets.test.mjs`, the hook's `OVER`, or `ratchets=FAIL` at the floor: run `node tools/check/ratchets.mjs --explain`.
Per red metric it prints ceiling -> measured, the fragment that owns it (`tests/data/ratchets.d/<branch>.json`; never
hand-write one: `protect-files` refuses it) and the ONE command to run; the test's failure message names the same one.
Shrink the count first; a raise is that command plus the reason it asks for. A `sync-pr` conflict hand-back keeps the
branch's fragment as the branch had it: finish that merge with `APEX_RATCHET_BRANCH=<branch>` set.

## "Live" is an ancestry test

- A green PR does not prove Pages. PR CI and Pages (`pages.yml`) are separate verdicts; `pages.yml` gates the tip
  once and publishes exactly that commit, and the deploy push starts Pages' reusable CI gate, not a separate
  ship-push CI run. `ci-watch.mjs --pages` watches it after a deploy-branch push.
- **Live means your commit is an ANCESTOR of the live `apex-sha`**: ask agent `deploy-research`; never curl
  github.io from the main context.

## Tip fixes

A red deploy branch is claimed through the Board and fixed by a PR that holds only the repair and opens ready
([cancelled-and-sync.md](cancelled-and-sync.md) §When to sync, the fixer); the deploy branch is never pushed to. Before
opening a tip fix, list the open PRs of the last hour that name the failing test or carry `deploy:red`; if one exists,
comment there instead of opening a second.
