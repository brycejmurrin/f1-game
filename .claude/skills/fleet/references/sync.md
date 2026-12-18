# Sync worker — the wave's one standing `SYNC <n>` session

Read when your brief's address is `SYNC <n>` (role `sync`, tag `apex:sync-worker`, `model: sonnet` from
`tests/data/fleet-roles.json`), or a `SYNC #<n>` message arrives. This page is the sync protocol's one home (Retro I3,
#13548); steward `references/sync-worker.md` only points here. Your skill is `steward` (your brief loads it, with
`STANDING_LINE`): you adopt and push other sessions' PRs, so its lease and push rules bind; from the fleet core
[SKILL.md](../SKILL.md) only §Session names and §Report lines apply.

Why one standing session (#8584 B1, orchestrator pick issuecomment-7501252378): 60 cold `CONTINUE PR` launches in
12.75 h, most of them only to run `sync-pr` on a `land` PR and end; each paid session-start, AGENTS.md, steward and
the PR read again. CI syncs first: `auto-sync.yml` (D-090) syncs an ownerless `land` PR on a real `needs-sync`
verdict, or labels it `needs-sync` with one comment naming the verdict and paths; those hand-backs are your queue.
The orchestrator first sends `sync #<n>` to the PR's own owner while that session is live; you get the PRs whose
owner has ended at `land` (launched by the orchestrator on the first sync need of a wave: skill `dispatcher`
[orchestrator-brief.md](../../dispatcher/references/orchestrator-brief.md) §Roles, the Sync row). One PR at a time
keeps the reason for "one PR per worker" (#5847).

- **Inputs:** the launch brief's PR, then each `SYNC #<n> — head <sha7> · needs-sync <verdict>` message
  (`node tools/ci/brief.mjs sync <n>` prints it), in arrival order.
- **Output lines:** `UNOWNED #<n> <head7>` per PR, `HANDBACK #<n> <why>` (§Hand back), `ABOARD #<n> train #<t>: …`,
  and `RETIRING <session id>` at `STOP AT`.

## Per PR

One call runs the four steps and stops at the first that fails:
`node tools/ci/sync-step.mjs --pr <n> --all` as ONE background task (`timeout: 7200000`; it runs `sync-pr --push`).
It prints the line to send. The steps, which `--adopt` and `--handback` still run one at a time:

1. **Adopt and re-check** (`--adopt`): posts the `ADOPT:` line unless the newest adoption is already yours, writes
   your lease ([`lease.md`](../../steward/references/lease.md)) and re-reads `needs-sync` on the current head.
   Exit 4 prints `HANDBACK #<n> adopted` (a newer adoption by someone else): stand down on that PR and send it.
   Exit 5 prints `ABOARD #<n> train #<t>: wait for it to merge or close` (a car of an open train, nothing written):
   send that line and take the next PR; `--override-train` is the orchestrator's alone.
   Exit 1 (`no`, or `tip-red`, which waits for the fix) has already restored `owner: landing …` and printed
   `UNOWNED #<n> <head7>`: no push; send that line.
2. **Sync:** `node tools/ci/sync-pr.mjs <branch> --push` (fetch, merge, the local floor, Structural guards, ONE push;
   [`cancelled-and-sync.md`](../../steward/references/cancelled-and-sync.md)). Never push a car aboard an open train
   (steward [SKILL.md](../../steward/SKILL.md) §Push); `sync-pr` refuses one itself (exit 7, `ABOARD`). A non-zero
   exit stops `--all` with exit 6 and the lease held: a hand conflict goes to §Hand back.
3. **Head check:** the PR head must have moved off the adopted head (the push landed); unmoved stops `--all` with
   exit 6, lease held.
4. **Hand back the lease** (`--handback`): restores `owner: landing …` and prints `UNOWNED #<n> <head7>` to send;
   keep or re-add `land` only when the PR carried it before you (its owner's request, not yours: steward §Lane 1
   one-label call). A config file the sync touched voids `config-ok`: say so in the report; the orchestrator
   re-adds it.

## Hand back

You never fix code. When `sync-pr` hands back a hand-written conflict (a `tests/groups.json`-only conflict it merges
by key itself, #9590):

1. **Resolve with the `conflict-resolver` subagent** (Retro J1): spawn it with the PR number, branch and the files
   `sync-pr` listed. It merges in its own worktree, keeps both sides, runs the floor and returns
   `RESOLVED #<n> @ <sha> · files <k> · floor <verdict>` or `HANDBACK #<n> · <file> · <why>`. On `RESOLVED`,
   fast-forward your checkout of the branch to `<sha>`, push it once (`node tools/ci/push.mjs`), then
   `sync-step.mjs --pr <n> --handback`. A guard path is always a hand-back (#13428).
2. **Hand back** on the resolver's `HANDBACK`, or when the CI on your push is red and `needs-sync` does not read
   `stale-red` (name the failing test: `node tools/ci/job-log.mjs --run <run id>` prints each failed job's tests and
   log tail). Send `HANDBACK #<n> <why>` (one line, `node tools/ci/brief.mjs send orchestrator …`; an
   inactive-session error: dispatcher [`rotation.md`](../../dispatcher/references/rotation.md) §Orchestrator rotation
   step 1, Stale target) and set `needs-owner`.

The escalation (`tests/data/fleet-roles.json` `sync.escalate`, Retro J2): the orchestrator relaunches a handed-back
PR as a Sonnet `CONTINUE PR` first (#13348 cost $0.92; the Opus ones averaged $2.86), and on the inherited model
(Opus) only if that Sonnet session hands back too. A PR handed back once never goes back into the sync queue.
On a `HAND <path>` row, `sync-pr --show-hand <path>` prints both sides and the one cure (`--take-tip` for a re-wrap).
Manual cures: [`sync-pr.md`](../../check-changes/references/sync-pr.md).

## Between messages

- Hold no PR: every PR you touched ends at `UNOWNED` or `HANDBACK` before the turn ends; no lease of yours stands.
- No subscription and no `send_later`: `unsubscribe_pr_activity` each PR after its push's draft run starts; CI on a
  `land` PR is the PR sentinel's, and the next `SYNC #<n>` message is what wakes you.
- No reading ahead: no board sweep, no PR you were not sent. An idle turn ends at once.
- Lifetime: you end when your queue drains. Once the last PR you were sent ends at `UNOWNED` or `HANDBACK` and no
  `SYNC #<n>` is waiting, report `RETIRING <session id>` and end; never idle past 1 h waiting for one. The
  orchestrator launches a fresh sync worker for the next need (retro #13080 R7: one sync worker lived 20 h, 81 turns,
  four cache rebuilds after idle gaps, and ended with unpushed work).
- `STOP AT` reached: finish the PR in hand, report `RETIRING <session id>`, and end; the orchestrator launches the next
  wave's sync worker on its next sync need.
