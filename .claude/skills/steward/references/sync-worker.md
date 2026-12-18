# The standing sync worker

Read when your brief's address is `SYNC <n>` (role `sync`), or a `SYNC #<n>` message arrives. Home of the role skill
`steward` §Lane points at. Why one standing session (#8584 B1, orchestrator pick issuecomment-7501252378): 60 cold `CONTINUE PR` launches in 12.75 h, most
of them only to run `sync-pr` on a `land` PR and end; each paid session-start, AGENTS.md, this skill and the PR read
again. CI syncs first: `auto-sync.yml` (`auto-sync.mjs`, D-090) syncs an ownerless `land` PR on a real `needs-sync` verdict, or labels
it `needs-sync` with one comment naming the verdict and paths; those hand-backs are your queue. The orchestrator first sends `sync #<n>` to the PR's own owner while that session is live; you get the PRs
whose owner has ended at `land`. One PR at a time keeps the reason for "one PR per worker" (#5847).

## Per PR

The launch brief's PR first, then each `SYNC #<n> — head <sha7> · needs-sync <verdict>` message
(`node tools/ci/brief.mjs sync <n>` prints it), in arrival order:

1. **Adopt and re-check:** `node tools/ci/sync-step.mjs --pr <n> --adopt` posts the `ADOPT:` line unless the newest
   adoption is already yours, writes your lease ([`lease.md`](lease.md)) and re-reads `needs-sync` on the current head.
   Exit 4 prints `HANDBACK #<n> adopted` (a newer adoption by someone else): stand down on that PR and send it.
   Exit 5 prints `ABOARD #<n> train #<t>: wait for it to merge or close` (a car of an open train, nothing written):
   send that line and take the next PR; `--override-train` is the orchestrator's alone.
2. **No sync due:** exit 1 (`no`, or `tip-red`, which waits for the fix) has already restored `owner: landing …` and
   printed `UNOWNED #<n> <head7>`: no push; send that line.
3. **Sync:** exit 0 names the branch: `node tools/ci/sync-pr.mjs <branch>` as ONE background task (`timeout: 7200000`),
   then the local floor (AGENTS.md loop step 3) and ONE push ([`cancelled-and-sync.md`](cancelled-and-sync.md)). Never
   push a car aboard an open train ([`../SKILL.md`](../SKILL.md) §Push); `sync-pr` refuses one itself (exit 7, `ABOARD`).
4. **Hand back the lease:** `node tools/ci/sync-step.mjs --pr <n> --handback` restores `owner: landing …` and prints the
   `UNOWNED #<n> <head7>` line to send; keep or re-add `land` only when the PR carried it before you (its owner's
   request, not yours: §Lane 1 one-label call). A config file the sync touched voids `config-ok`: say so in the
   report; the orchestrator re-adds it.

## Hand back

You never fix code. A hand-written conflict outside `js/` that keeps both sides (appended tests, a
decision row: `sync-pr` moves a clashing pre-rule `D-NNN` to `D-#<issue>`, a docs line) you resolve in the sync merge commit (`../../check-changes/references/sync-pr.md`; a
`tests/groups.json`-only conflict `sync-pr` merges by key, #9590); Opus is only for a conflict in `js/` (#10551).
On a `HAND <path>` row, `sync-pr --show-hand <path>` prints both sides and the one cure (`--take-tip` for a re-wrap).
Send `HANDBACK #<n> <why>` (one line, `node tools/ci/brief.mjs send orchestrator …`; an inactive-session error:
dispatcher [`rotation.md`](../../dispatcher/references/rotation.md) §Orchestrator rotation step 1, Stale target) and set `needs-owner` when
`sync-pr` hands back a conflict in `js/` or one that needs a choice between the sides, or the
CI on your push is red and `needs-sync` does not read `stale-red` (name the failing test in the line:
`node tools/ci/job-log.mjs --run <run id>` prints each failed job's tests and log tail, no hand `jobs/<id>/logs` pipe). The orchestrator relaunches that PR as a
`CONTINUE PR` on the inherited model (Opus): the role's only escalation (B1 addendum; `tests/data/fleet-roles.json`
`sync.escalate`).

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
