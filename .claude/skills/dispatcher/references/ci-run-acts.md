# CI run acts — the orchestrator only

_Moved from skill `steward` (#8018): workers never need this block; the one-line rule stays in the steward body._

The orchestrator is the session Bryce steers in his own chat that launches workers with `create_session` (skill
`dispatcher` [`references/orchestrator-brief.md`](orchestrator-brief.md)); every other session,
a launched worker or a subagent, is a worker. **Run acts, every host:** an owner may re-run a run cancelled with zero
failed jobs once, only via `node tools/ci/ci-rerun.mjs <id>` (never a connector or UI button); every other run act is
the orchestrator's, `gh api` REST only (Bryce 2026-11-18; `bash-guard.sh` refuses `gh run cancel` and force-cancel):
- **Cancel** (`gh api -X POST repos/{o}/{r}/actions/runs/<id>/cancel`, #7958, Bryce 2026-12-01). A superseded head's run is
  replaced by the next push; a run stuck past its job's `timeout-minutes` or a queue jam that keeps runners from the
  deploy tip is the orchestrator's to decide under D-067 (AGENTS.md §Coordination; cancel it, logged); only what
  stays Bryce's goes to him (`needs-decision`, one comment naming the run). Never the running Pages train on the deploy tip.
- **Re-run failed jobs** (`gh api -X POST repos/{o}/{r}/actions/runs/<id>/rerun-failed-jobs`, never a whole run) only
  for an INFRA failure (runner lost, checkout, set-up) to get a verdict. Never to turn a test failure green: a pass on
  the re-run is still a red named in the PR (AGENTS.md rule 9), and merge-gate refuses a green whose earlier attempt
  had a red job ([`land.md`](../../steward/references/land.md)).
  **Canary first** (retro #13753 R2: 8 re-runs fired into a live checkout outage and 6 re-failed): before a wave of
  infra re-runs, re-run ONE run (the oldest red) and fan out to the rest only after its re-run is green; while the
  canary re-fails at the same step, the outage is on: re-run nothing else and try one canary again after ~10 min.
  One `INFRA #<n>` line per PR is the worker's whole ask (skill `steward` §Red 4); the worker has handed off by then.
- **Dispatch** (`gh api repos/{o}/{r}/actions/workflows/<file>/dispatches -f ref=<branch> -f 'inputs[k]=v'`): `ci.yml`
  (a group run) on any branch, `pages.yml` on the deploy branch only, by file name, never a numeric id.
- **Pause** (#13305, Bryce 2026-12-17): add `dispatch:ci-pause` to the open `Dispatch` issue (one-label call) to pause
  every PR's ci.yml run at its `ci-freeze` job; never a `deploy:red` fixer, a `revert/*` or `train/*` head, the Pages
  train, schedule or dispatch. Remove the label to resume: `ci-resume.yml` re-runs each paused head's newest run (capped
  per pass; dispatch it with `dry_run` to preview). The orchestrator or Bryce flips it, never a worker. Tip-red drafts
  pause and resume on their own. A paused run reads `paused` on pr-board (not green, nothing to fix). A READY PR paused
  mid-queue is not a retry (#15689): merge-gate reads the resumed attempt as the head's one run when the earlier attempt
  only paused (`rootFailures` `paused`: the `CI` job failed at its `Not paused by ci-freeze` step alone, every other job
  skipped), and reads a copied job's recorded base from that attempt, so nobody pushes a fresh commit for it;
  `ci-rerun.mjs` refuses a paused run.
- **409 on cancel** (#13805): a run whose cancel answers 409 and stays `queued` is stuck on GitHub's side. Add it to
  `tests/data/stuck-runs.json` (id, firstSeen, reason), so pr-board, land-stall and ci-watch skip it; Bryce asks
  GitHub Support to purge it. Never force-cancel, and never retry the cancel in a loop.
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
