# The standing sync worker

Read when your brief's address is `SYNC <n>` (role `sync`), or a `SYNC #<n>` message arrives. Home of the role skill
`steward` §Lane points at. Why one standing session (#8584 B1, orchestrator pick issuecomment-7501252378): 60 cold `CONTINUE PR` launches in 12.75 h, most
of them only to run `sync-pr` on a `land` PR and end; each paid session-start, AGENTS.md, this skill and the PR read
again. The orchestrator first sends `sync #<n>` to the PR's own owner while that session is live; you get the PRs
whose owner has ended at `land`. One PR at a time keeps the reason for "one PR per worker" (#5847).

## Per PR

The launch brief's PR first, then each `SYNC #<n> — head <sha7> · needs-sync <verdict>` message
(`node tools/ci/brief.mjs sync <n>` prints it), in arrival order:

1. **Adopt:** post the `ADOPT:` line the message carries (`adopts PR #<n> — <host>:<session id> head <sha7>`) unless
   the newest adoption comment is already yours, and write your lease (`owner: <host>:<id> until <ISO UTC>`,
   [`lease.md`](lease.md)). A newer adoption by someone else: stand down on that PR, report `HANDBACK #<n> adopted`.
2. **Re-check:** `node tools/ci/needs-sync.mjs <branch>` on the current head. Not a sync verdict any more (`no`, or
   `tip-red`, which waits for the fix): no push; restore `owner: landing …`, report `UNOWNED #<n> <head7>`.
3. **Sync:** `node tools/ci/sync-pr.mjs <branch>` as ONE background task (`timeout: 7200000`), then the local floor
   (AGENTS.md loop step 3) and ONE push ([`cancelled-and-sync.md`](cancelled-and-sync.md)). Never push a car aboard an
   open train (§Push).
4. **Hand back the lease:** Hand-off `owner: landing <host>:<id> until <ISO UTC>`; keep or re-add `land` only when the
   PR carried it before you (its owner's request, not yours: §Lane 1 one-label call); report `UNOWNED #<n> <head7>`.
   A config file the sync touched voids `config-ok`: say so in the report; the orchestrator re-adds it.

## Hand back

You never fix code. Send `HANDBACK #<n> <why>` (one line, `node tools/ci/brief.mjs send orchestrator …`) and set
`needs-owner` when `sync-pr` hands back a hand-written conflict (`../../check-changes/references/sync-pr.md`), or the
CI on your push is red and `needs-sync` does not read `stale-red`. The orchestrator relaunches that PR as a
`CONTINUE PR` on the inherited model (Opus): the role's only escalation (B1 addendum; `tests/data/fleet-roles.json`
`sync.escalate`).

## Between messages

- Hold no PR: every PR you touched ends at `UNOWNED` or `HANDBACK` before the turn ends; no lease of yours stands.
- No subscription and no `send_later`: `unsubscribe_pr_activity` each PR after its push's draft run starts; CI on a
  `land` PR is the PR sentinel's, and the next `SYNC #<n>` message is what wakes you.
- No reading ahead: no board sweep, no PR you were not sent. An idle turn ends at once.
- `STOP AT` reached: finish the PR in hand, report `RETIRING <session id>`, and end; the orchestrator launches the next
  wave's sync worker on its next sync need.
