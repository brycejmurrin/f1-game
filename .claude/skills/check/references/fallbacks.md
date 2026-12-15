# /check fallbacks — what check-status.mjs reads, line by line

Read only when a `check-status.mjs` line says `unknown`, or the tool itself fails. Each step is the source of one
line of the /check shape; run only the step for the line you lack.

1. **PR / head line.** `node tools/ci/session-status.mjs --summary --pr` — branch, push/dirty state and PR/CI
   snapshot. It finds OPEN PRs only: "no open PR" may mean merged — check with `gh api "repos/brycejmurrin/f1-game/pulls?state=all&head=brycejmurrin:<branch>"`
   (or MCP `list_pull_requests` with `state: all`), then pass `--pr <n>` (`ci-watch.mjs --pr <n> --once` also
   prints the PR line, merged or not). Use `git rev-parse HEAD` when the snapshot has no head SHA. No PR is not
   evidence that no run exists.
2. **CI line.** `node tools/ci/ci-watch.mjs --sha <head> --once` — the `= ci …` line (its default floor is the PR's
   last ready/reopen event, so an older head reads `none`: add `--since none` to look further back). Anything but
   `passed` is not green: `running (0 failed)` is not stale; `none` = no run counted on that sha; `cancelled` = a
   timeout until proven otherwise (AGENTS.md rule 8); exit 124 under `--once` is "not yet", not a hang;
   `superseded (merged)` → re-read with `--sha <merge sha>`; any other `superseded` → re-read on the sha it names;
   `unknown` = no API evidence. `--once` never waits long enough to print `blocked`: conflicts show as
   `mergeable_state dirty` in step 1.
3. **gate line.** `gh api repos/brycejmurrin/f1-game/commits/<head>/statuses`, newest `context: gate` (ci-watch does
   not read statuses). Absent on a draft or a PR without `land` is expected. For one PR's land readiness (Plan,
   LAND/WAIT) `node tools/ci/pr-board.mjs --pr <n>`: its READY column is the `Structural guards` / ready-gate
   verdict; its MERGE column is this `gate` status, with age, measured tip and the STALE / REFUSED / ARM-RACE /
   CLEAN-UNARMED flags (#7837). check-status prints only the age and STALE (pending or success older than
   `STALE_MIN`, `tools/ci/lib/merge-status.mjs`); the tip and the other flags need pr-board.
4. **run line.** Only a test-run log (tooling-fast, `floor-*`, `verification-*`, test-bg, preflip, deploy) in
   `artifacts/logs/` newer than the head commit counts; other logs there (skill inventories, CI job logs,
   run-f1-game transcripts) are not runs. Its closing `= …` line: `= tooling-fast passed|failed …`, a `test-bg`
   log's `= bg exit N`, `= preflip passed|failed …`. No closing line = still running.
5. **live line**, only when liveness is asked. An OPEN, unmerged PR is not live (`merged: false` settles it).
   Otherwise agent `deploy-research` returns the live `apex-sha` (steward `references/ci-verdicts.md` §"Live" is an
   ancestry test); pass it as `check-status.mjs --live-sha <sha>`, or by hand
   `git merge-base --is-ancestor <head> <live sha>` — exit 0 means live; exit 1 means not live only in a full clone.
   If `git rev-parse --is-shallow-repository` prints `true`, first run
   `git fetch --deepen=200 origin claude/f1-game-project-26h3ng` (or `--unshallow`) and retry; a head that is not
   on the deploy branch also needs `git fetch origin pull/<n>/head` before merge-base can see it. Any other result
   — an empty live read, a missing commit, exit 128 — is unknown, never "not live". A merged topic commit can be
   live while the local branch is still a topic branch.
